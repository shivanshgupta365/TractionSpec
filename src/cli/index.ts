#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { File } from "node:buffer";
import { Command } from "commander";
import {
  dataProviderNames,
  id,
  providerNames,
  researchModes,
  targetModes,
  type DataProviderName,
  type ProviderName,
  type ResearchMode,
  type TargetMode,
} from "@/lib/domain";
import { buildMarketSpec, parseUpload } from "@/server/pipeline";
import {
  addWorkspaceSource,
  archiveWorkspace,
  createWorkspace,
  getActiveWorkspaceId,
  getResearchPolicy,
  getWorkspace,
  listWorkspaces,
  saveWorkspace,
  setActiveWorkspace,
  updateResearchPolicy,
  updateWorkspace,
} from "@/server/store";
import {
  addAccountWithEvidence,
  addPublicEvidence,
  approveContact,
  audit,
  createCampaign,
} from "@/server/gtm";
import { runPublicResearch, braveConfigured } from "@/server/research";
import { doctorStore } from "@/server/store";
import { getPublicConnections } from "@/server/connections";
import {
  listDataConnections,
  saveDataProviderKey,
  testDataConnection,
} from "@/server/data-connections";
import {
  campaignFingerprints,
  createDiscoveryJob,
  discoveryContinuationInput,
  getDiscoveryJob,
  listDiscoveryEvents,
  listDiscoveryJobs,
} from "@/server/discovery/repository";
import { processDiscoveryJob } from "@/server/discovery/worker";
import { verifyEmail } from "@/server/enrichment/providers/hunter";
import { canStartSequence } from "@/lib/scoring";
import {
  customCompatibilityModes,
  listCustomModelConnections,
  saveCustomModelConnection,
  testCustomModelConnection,
  type CustomCompatibilityMode,
} from "@/server/custom-models";
import {
  createSpecAiThread,
  getSpecAiThread,
} from "@/server/spec-ai/repository";
import { runSpecAiMessage } from "@/server/spec-ai/runtime";
import { calculateResearchReadiness } from "@/server/public-research/readiness";
import {
  specAiContextModes,
  type SpecAiContextMode,
  type SpecAiModelSelection,
} from "@/server/spec-ai/types";

const program = new Command();
program
  .name("tspec")
  .description("TractionSpec — from product truth to paid design partners")
  .version("0.4.1");

const providerEnvironment: Record<DataProviderName, string> = {
  brave: "BRAVE_SEARCH_API_KEY",
  hunter: "HUNTER_API_KEY",
  prospeo: "PROSPEO_API_KEY",
  apollo: "APOLLO_API_KEY",
  pdl: "PDL_API_KEY",
};
const terminalJobStatuses = new Set([
  "complete",
  "partial",
  "failed",
  "cancelled",
  "exhausted",
  "quota_blocked",
  "rate_limited",
]);

function requireDataProvider(value: string): DataProviderName {
  if (!(dataProviderNames as readonly string[]).includes(value))
    throw new Error(
      `Provider must be one of: ${dataProviderNames.join(", ")}.`,
    );
  return value as DataProviderName;
}

function requireTargetMode(value: string): TargetMode {
  if (!(targetModes as readonly string[]).includes(value))
    throw new Error(`Mode must be one of: ${targetModes.join(", ")}.`);
  return value as TargetMode;
}

async function readPipedSecret() {
  if (process.stdin.isTTY) return undefined;
  let value = "";
  for await (const chunk of process.stdin) value += String(chunk);
  return value.trim();
}

async function resolveCampaign(campaignId?: string) {
  const workspace = await getWorkspace();
  const campaign = campaignId
    ? workspace.campaigns.find((item) => item.id === campaignId)
    : workspace.campaigns[0];
  if (!campaign)
    throw new Error(
      "Create a campaign first with `tspec campaign create` or pass --campaign <id>.",
    );
  return { workspace, campaign };
}

function boundedInteger(
  value: string | undefined,
  label: string,
  minimum: number,
  maximum: number,
) {
  if (value === undefined) return undefined;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum)
    throw new Error(`${label} must be between ${minimum} and ${maximum}.`);
  return parsed;
}

function appendValue(value: string, previous: string[]) {
  return [...previous, value];
}

function printJob(jobId: string) {
  const job = getDiscoveryJob(jobId);
  if (!job) throw new Error("Discovery job not found.");
  console.log(
    JSON.stringify(
      {
        id: job.id,
        workspaceId: job.workspaceId,
        campaignId: job.campaignId,
        parentJobId: job.parentJobId,
        mode: job.targetMode,
        status: job.status,
        stage: job.stage,
        requested: job.requestedCount,
        counts: job.counts,
        cursors: job.cursors,
        errorCode: job.errorCode,
        error: job.errorMessage,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        completedAt: job.completedAt,
        events: listDiscoveryEvents(job.id).slice(-10),
      },
      null,
      2,
    ),
  );
  return job;
}

async function activateSequence(sequenceId: string) {
  const workspace = await getWorkspace();
  const item = workspace.sequences.find(
    (candidate) => candidate.id === sequenceId,
  );
  if (!item) throw new Error("Sequence not found.");
  if (!workspace.gmail?.email)
    throw new Error("Connect Gmail before activation.");
  item.campaignConfirmedAt = new Date().toISOString();
  const gate = canStartSequence(
    item,
    workspace.messages,
    workspace.accounts,
    workspace.outboundStopped,
  );
  if (!gate.ok) throw new Error(gate.reason);
  const unapproved = workspace.messages.filter(
    (message) =>
      item.messageIds.includes(message.id) && message.status !== "approved",
  );
  if (unapproved.length)
    throw new Error(
      "Every sequence message must be founder-approved before activation.",
    );
  item.status = "active";
  item.startedAt = new Date().toISOString();
  await saveWorkspace(workspace);
  console.log(`Sequence ${sequenceId} activated (max ${item.dailyLimit}/day).`);
}

program
  .command("init <company>")
  .description("Initialize a local Company Spec workspace")
  .action(async (company: string) => {
    const workspace = await getWorkspace();
    const wasDefaultName = workspace.workspaceName === "Your company";
    workspace.companyName = company;
    if (wasDefaultName) workspace.workspaceName = company;
    await saveWorkspace(workspace);
    await writeFile(
      path.join(process.cwd(), ".tractionspec.json"),
      JSON.stringify(
        { company, localMode: true, createdAt: new Date().toISOString() },
        null,
        2,
      ),
    );
    console.log(`Initialized TractionSpec for ${company}.`);
  });

const workspaceCommands = program
  .command("workspace")
  .description("Create, select, rename, and archive isolated workspaces");
workspaceCommands
  .command("list")
  .option("--all", "Include archived workspaces")
  .description("List local workspaces and the active selection")
  .action(async (options: { all?: boolean }) => {
    const rows = await listWorkspaces({ includeArchived: options.all });
    console.table(
      rows.map((item) => ({
        active: item.active ? "*" : "",
        id: item.id,
        workspace: item.workspaceName,
        company: item.companyName,
        sources: item.sourceCount,
        archived: item.archivedAt ?? "",
        updated: item.updatedAt,
      })),
    );
  });
workspaceCommands
  .command("create <name>")
  .requiredOption(
    "--company <company>",
    "Company identity kept separate from the workspace name",
  )
  .option(
    "--goal <objective>",
    "GTM objective",
    "Recruit three paid design partners",
  )
  .option("--provider <provider>", "Default built-in model provider", "openai")
  .option("--model <model>", "Default model id", "gpt-5.6")
  .description("Create and activate a named workspace")
  .action(
    async (
      name: string,
      options: {
        company: string;
        goal: string;
        provider: string;
        model: string;
      },
    ) => {
      if (!(providerNames as readonly string[]).includes(options.provider))
        throw new Error(
          `Provider must be one of: ${providerNames.join(", ")}.`,
        );
      const workspace = await createWorkspace({
        workspaceName: name,
        companyName: options.company,
        objective: options.goal,
        selectedProvider: options.provider as ProviderName,
        selectedModel: options.model,
      });
      console.log(
        `Created and selected ${workspace.workspaceName} (${workspace.companyName}) — ${workspace.id}`,
      );
    },
  );
workspaceCommands
  .command("use <id>")
  .description("Make a workspace active for the app and CLI")
  .action(async (workspaceId: string) => {
    const workspace = await setActiveWorkspace(workspaceId);
    console.log(
      `Active workspace: ${workspace.workspaceName} (${workspace.companyName}) — ${workspace.id}`,
    );
  });
workspaceCommands
  .command("rename <id> <name>")
  .option("--company <company>", "Also update the company identity")
  .description("Rename a workspace without changing its sources or GTM records")
  .action(
    async (
      workspaceId: string,
      name: string,
      options: { company?: string },
    ) => {
      const workspace = await updateWorkspace(
        (current) => {
          const workspaceName = name.trim().slice(0, 120);
          if (!workspaceName)
            throw new Error("Workspace name cannot be empty.");
          current.workspaceName = workspaceName;
          if (options.company !== undefined) {
            const company = options.company.trim().slice(0, 200);
            if (!company) throw new Error("Company name cannot be empty.");
            current.companyName = company;
          }
        },
        "CLI workspace rename",
        workspaceId,
      );
      console.log(
        `Renamed workspace to ${workspace.workspaceName}${options.company ? ` for ${workspace.companyName}` : ""}.`,
      );
    },
  );
workspaceCommands
  .command("archive <id>")
  .description(
    "Archive a workspace; the last live workspace cannot be archived",
  )
  .action(async (workspaceId: string) => {
    const archived = await archiveWorkspace(workspaceId);
    console.log(
      `Archived ${archived.workspaceName}. Active workspace: ${getActiveWorkspaceId()}.`,
    );
  });

program
  .command("connect <provider> [model]")
  .description("Select an API or local CLI provider for the next run")
  .action(async (provider: string, model?: string) => {
    if (!(providerNames as readonly string[]).includes(provider))
      throw new Error(`Provider must be one of: ${providerNames.join(", ")}`);
    const workspace = await getWorkspace();
    workspace.selectedProvider = provider as typeof workspace.selectedProvider;
    workspace.selectedModel = model ?? workspace.selectedModel;
    delete workspace.selectedModelConnectionId;
    await saveWorkspace(workspace);
    console.log(
      `Selected ${provider}${model ? ` / ${model}` : ""}. Credentials remain in your environment or local CLI keychain.`,
    );
  });
const providers = program
  .command("providers")
  .description("Manage Keychain-backed GTM data providers");
providers
  .command("connect <provider>")
  .option(
    "--key <key>",
    "API key (prefer an environment variable or piped stdin so shell history stays clean)",
  )
  .option("--id <id>", "Stable custom-connection id")
  .option("--name <name>", "Custom connection display name")
  .option("--base-url <url>", "OpenAI-compatible API base URL")
  .option("--mode <mode>", "responses or chat_completions", "chat_completions")
  .option("--model <model>", "Custom endpoint model id")
  .option("--no-test", "Save without making a connection test")
  .description("Connect a data provider or an OpenAI-compatible custom model")
  .action(
    async (
      value: string,
      options: {
        key?: string;
        id?: string;
        name?: string;
        baseUrl?: string;
        mode: string;
        model?: string;
        test: boolean;
      },
    ) => {
      if (value === "custom") {
        if (!options.name || !options.baseUrl || !options.model)
          throw new Error(
            "Custom connections require --name, --base-url, and --model.",
          );
        if (
          !(customCompatibilityModes as readonly string[]).includes(
            options.mode,
          )
        )
          throw new Error(
            `Custom mode must be one of: ${customCompatibilityModes.join(", ")}.`,
          );
        const apiKey =
          options.key?.trim() ||
          process.env.CUSTOM_MODEL_API_KEY?.trim() ||
          (await readPipedSecret());
        const connection = await saveCustomModelConnection({
          id: options.id,
          displayName: options.name,
          baseUrl: options.baseUrl,
          compatibilityMode: options.mode as CustomCompatibilityMode,
          modelId: options.model,
          apiKey: apiKey || undefined,
        });
        const tested = options.test
          ? await testCustomModelConnection(connection.id)
          : connection;
        await updateWorkspace((workspace) => {
          workspace.selectedModelConnectionId = connection.id;
        }, "CLI selected custom model");
        if (options.test && !tested.live)
          throw new Error(
            tested.lastError ?? "The custom model connection test failed.",
          );
        console.log(
          `${tested.displayName} saved${tested.live ? " and live" : ""} — ${tested.id}. It is selected for the active workspace.`,
        );
        return;
      }
      const provider = requireDataProvider(value);
      const key =
        options.key?.trim() ||
        process.env[providerEnvironment[provider]]?.trim() ||
        (await readPipedSecret());
      if (!key)
        throw new Error(
          `Provide the key through ${providerEnvironment[provider]}, piped stdin, or --key.`,
        );
      await saveDataProviderKey(provider, key);
      if (options.test) {
        const connection = await testDataConnection(provider);
        console.log(
          `${provider} connected and live${connection.keyHint ? ` (${connection.keyHint})` : ""}.`,
        );
      } else
        console.log(
          `${provider} saved in macOS Keychain. Run \`tspec providers test ${provider}\` before discovery.`,
        );
    },
  );
providers
  .command("test <provider>")
  .description("Test a saved data-provider credential")
  .action(async (value: string) => {
    const provider = requireDataProvider(value);
    const connection = await testDataConnection(provider);
    console.log(JSON.stringify(connection, null, 2));
  });
providers
  .command("status")
  .description("Show configured provider capabilities and live state")
  .action(async () => {
    const connections = await listDataConnections();
    console.table(
      Object.values(connections).map((item) => ({
        provider: item.provider,
        saved: item.saved,
        credential: item.credentialAvailable,
        live: item.live,
        key: item.keyHint ?? "",
        error: item.lastError ?? "",
      })),
    );
    const custom = listCustomModelConnections();
    if (custom.length)
      console.table(
        custom.map((item) => ({
          id: item.id,
          name: item.displayName,
          endpoint: item.baseUrl,
          model: item.modelId,
          mode: item.compatibilityMode,
          live: item.live,
          key: item.keyHint ?? "keyless",
          capabilities: Object.entries(item.capabilities)
            .filter(([, enabled]) => enabled)
            .map(([name]) => name)
            .join(", "),
          error: item.lastError ?? "",
        })),
      );
  });
program
  .command("ingest <file>")
  .description(
    "Ingest a PRD, memo, Markdown, text, or PDF with page references",
  )
  .action(async (filename: string) => {
    const bytes = await readFile(filename);
    const name = path.basename(filename);
    const type = name.endsWith(".pdf")
      ? "application/pdf"
      : name.endsWith(".md")
        ? "text/markdown"
        : "text/plain";
    const file = new File([bytes], name, { type });
    const document = await parseUpload(file);
    const result = await addWorkspaceSource(getActiveWorkspaceId(), document);
    console.log(
      `Indexed ${document.name} as ${result.source.id} v${result.version.version} in ${result.workspace.workspaceName} (${document.pages.length} page${document.pages.length === 1 ? "" : "s"}).`,
    );
  });
program
  .command("build")
  .option("--goal <goal>", "Founder objective")
  .option("--provider <provider>")
  .option("--model <model>")
  .description("Build the cited Market Spec")
  .action(async (options) => {
    const workspace = await getWorkspace();
    if (options.goal) workspace.objective = options.goal;
    if (options.provider) workspace.selectedProvider = options.provider;
    if (options.model) workspace.selectedModel = options.model;
    await buildMarketSpec(workspace);
    await saveWorkspace(workspace);
    console.log(`Built Market Spec: ${workspace.marketSpec?.title}`);
  });
const research = program
  .command("research")
  .description("Public-source research operations");
research
  .command("accounts")
  .requiredOption("--name <name>")
  .requiredOption("--domain <domain>")
  .requiredOption("--url <url>")
  .requiredOption("--excerpt <excerpt>")
  .description("Add a bounded public-source account research record")
  .action(async (options) => {
    const workspace = await getWorkspace();
    const evidence = addPublicEvidence(workspace, {
      title: `${options.name} public evidence`,
      url: options.url,
      excerpt: options.excerpt,
      interpretation: "CLI-added public evidence; founder review required.",
      confidence: 0.65,
    });
    const account = addAccountWithEvidence(workspace, {
      name: options.name,
      domain: options.domain,
      evidenceId: evidence.id,
      whyNow: options.excerpt,
    });
    await saveWorkspace(workspace);
    console.log(
      `Added review-required account ${account.name} with evidence-derived score ${account.fitScore}.`,
    );
  });
research
  .command("policy")
  .option("--mode <mode>", "licensed, model_search, public_crawl, or hybrid")
  .option(
    "--seed <url>",
    "Seed URL for public crawl (repeatable)",
    appendValue,
    [],
  )
  .option("--clear-seeds", "Remove all saved seed URLs")
  .option("--depth <count>", "Maximum same-domain crawl depth, 0–3")
  .option("--pages <count>", "Maximum pages per run, 1–100")
  .option("--delay-ms <milliseconds>", "Per-domain crawl delay, minimum 1000")
  .description("Show or update the active workspace research policy")
  .action(
    async (options: {
      mode?: string;
      seed: string[];
      clearSeeds?: boolean;
      depth?: string;
      pages?: string;
      delayMs?: string;
    }) => {
      const workspaceId = getActiveWorkspaceId();
      if (
        !options.mode &&
        !options.seed.length &&
        !options.clearSeeds &&
        options.depth === undefined &&
        options.pages === undefined &&
        options.delayMs === undefined
      ) {
        console.log(
          JSON.stringify(await getResearchPolicy(workspaceId), null, 2),
        );
        return;
      }
      if (
        options.mode &&
        !(researchModes as readonly string[]).includes(options.mode)
      )
        throw new Error(
          `Research mode must be one of: ${researchModes.join(", ")}.`,
        );
      if (options.clearSeeds && options.seed.length)
        throw new Error("Use either --clear-seeds or --seed, not both.");
      const policy = await updateResearchPolicy(workspaceId, {
        mode: options.mode as ResearchMode | undefined,
        seedUrls: options.clearSeeds
          ? []
          : options.seed.length
            ? options.seed
            : undefined,
        maxDepth: boundedInteger(options.depth, "Depth", 0, 3),
        maxPages: boundedInteger(options.pages, "Page limit", 1, 100),
        crawlDelayMs: boundedInteger(
          options.delayMs,
          "Crawl delay",
          1000,
          86_400_000,
        ),
      });
      console.log(JSON.stringify(policy, null, 2));
    },
  );
program
  .command("draft")
  .command("outreach")
  .requiredOption("--account <accountId>")
  .option("--person <personId>")
  .description("Create an evidence-linked outreach draft")
  .action(async (options) => {
    const workspace = await getWorkspace();
    const account = workspace.accounts.find(
      (item) => item.id === options.account,
    );
    if (!account) throw new Error("Account not found.");
    const person = workspace.people.find((item) => item.id === options.person);
    const body = `Hi${person ? ` ${person.name.split(" ")[0]}` : ""},\n\nI noticed ${account.whyNow}\n\nWe are testing a bounded paid design-partner scope around this workflow, with a shared baseline and conversion decision. Would a 20-minute working conversation be useful?\n\nBest,\n${workspace.companyName}`;
    workspace.messages.push({
      id: id("message"),
      accountId: account.id,
      personId: person?.id,
      subject: `A proof plan for ${account.name}`,
      body,
      evidenceIds: account.evidenceIds,
      claimRisk: "clear",
      status: "draft",
      createdAt: new Date().toISOString(),
    });
    await saveWorkspace(workspace);
    console.log("Drafted evidence-linked outreach.");
  });
const sequence = program
  .command("sequence")
  .description("Control founder-authorized automated cadence");
sequence
  .command("start <id>")
  .description("Confirm and start a safe sequence")
  .action(activateSequence);
sequence
  .command("pause <id>")
  .description("Pause a running sequence")
  .action(async (sequenceId: string) => {
    const workspace = await getWorkspace();
    const item = workspace.sequences.find(
      (candidate) => candidate.id === sequenceId,
    );
    if (!item) throw new Error("Sequence not found.");
    item.status = "paused";
    item.pauseReason = "Paused from tspec CLI.";
    await saveWorkspace(workspace);
    console.log(`Sequence ${sequenceId} paused.`);
  });
sequence
  .command("activate <id>")
  .description("Founder-confirm and activate a safe sequence")
  .action(activateSequence);
sequence
  .command("status")
  .description("Show cadence safety state and send limits")
  .action(async () => {
    const workspace = await getWorkspace();
    console.table(
      workspace.sequences.map((item) => ({
        id: item.id,
        status: item.status,
        sentToday: item.sentToday,
        dailyLimit: item.dailyLimit,
        pauseReason: item.pauseReason ?? "",
      })),
    );
  });

const campaign = program
  .command("campaign")
  .description("Manage evidence-led GTM campaigns");
campaign
  .command("create <name>")
  .requiredOption("--goal <goal>")
  .option("--mode <mode>", "companies, people, or both", "both")
  .option("--vertical <vertical>")
  .option("--geo <geo>")
  .option("--signal <signal>")
  .option("--proof <proof>")
  .action(async (name: string, options) => {
    const workspace = await getWorkspace();
    const mode = ["companies", "people", "both"].includes(options.mode)
      ? options.mode
      : "both";
    const created = createCampaign(workspace, {
      name,
      goal: options.goal,
      targetMode: mode,
      verticals: options.vertical ? [options.vertical] : [],
      geographies: options.geo ? [options.geo] : [],
      signals: options.signal ? [options.signal] : [],
      desiredProof: options.proof,
    });
    await saveWorkspace(workspace);
    console.log(
      `Created ${created.campaign.name} (${created.campaign.targetMode}) — ${created.campaign.id}`,
    );
  });
research
  .command("run <campaignId>")
  .option("--mode <mode>", "companies, people, or both")
  .description("Run a Brave-backed public-source research pass")
  .action(async (campaignId: string, options) => {
    const workspace = await getWorkspace();
    const run = await runPublicResearch(workspace, campaignId, options.mode);
    await saveWorkspace(workspace);
    console.log(`Research ${run.status}: ${run.sourceCount} sources.`);
  });
const discover = program
  .command("discover")
  .description("Run the durable company and people discovery pipeline");
discover
  .option("--campaign <id>", "Campaign id (defaults to the newest campaign)")
  .option("--mode <mode>", "companies, people, or both")
  .option("--limit <count>", "Distinct targets to request", "25")
  .description("Discover companies, people, or both")
  .action(
    async (options: { campaign?: string; mode?: string; limit: string }) => {
      const { workspace, campaign } = await resolveCampaign(options.campaign);
      const mode = options.mode
        ? requireTargetMode(options.mode)
        : campaign.targetMode;
      const limit = Number.parseInt(options.limit, 10);
      if (!Number.isFinite(limit) || limit < 1 || limit > 100)
        throw new Error("Limit must be between 1 and 100.");
      const job = createDiscoveryJob({
        workspaceId: workspace.id,
        campaignId: campaign.id,
        targetMode: mode,
        requestedCount: limit,
      });
      console.log(
        `Discovery ${job.id} queued. Waiting for the durable pipeline…`,
      );
      await processDiscoveryJob(job.id);
      printJob(job.id);
    },
  );
discover
  .command("more <job-id>")
  .option("--limit <count>", "Additional distinct targets", "25")
  .description("Continue from saved cursors and exclude every prior result")
  .action(async (jobId: string, options: { limit: string }) => {
    const parent = getDiscoveryJob(jobId);
    if (!parent) throw new Error("Discovery job not found.");
    const limit = Number.parseInt(options.limit, 10);
    if (!Number.isFinite(limit) || limit < 1 || limit > 100)
      throw new Error("Limit must be between 1 and 100.");
    const job = createDiscoveryJob(
      discoveryContinuationInput(
        parent,
        campaignFingerprints(parent.campaignId),
        limit,
      ),
    );
    console.log(
      `Continuation ${job.id} queued from ${parent.id}. Waiting for the durable pipeline…`,
    );
    await processDiscoveryJob(job.id);
    printJob(job.id);
  });
discover
  .command("status [job-id]")
  .option("--campaign <id>")
  .description("Show a discovery job or recent durable jobs")
  .action(async (jobId: string | undefined, options: { campaign?: string }) => {
    const workspaceId = getActiveWorkspaceId();
    if (jobId) {
      const job = getDiscoveryJob(jobId);
      if (!job || (job.workspaceId && job.workspaceId !== workspaceId))
        throw new Error("Discovery job not found in the active workspace.");
      printJob(jobId);
      return;
    }
    console.table(
      listDiscoveryJobs(options.campaign, 20, workspaceId).map((job) => ({
        id: job.id,
        campaign: job.campaignId,
        mode: job.targetMode,
        status: job.status,
        stage: job.stage,
        companies: job.counts.companies,
        people: job.counts.people,
        contacts: job.counts.contacts,
        error: job.errorMessage ?? "",
      })),
    );
  });
const targets = program
  .command("targets")
  .description("Review and approve discovered targets");
targets
  .command("review <accountId>")
  .requiredOption(
    "--stage <stage>",
    "candidate, qualified, disqualified, contacted, replying, partner",
  )
  .description("Review a target account stage")
  .action(async (accountId: string, options: { stage: string }) => {
    const stages = [
      "candidate",
      "qualified",
      "disqualified",
      "contacted",
      "replying",
      "partner",
    ] as const;
    if (!(stages as readonly string[]).includes(options.stage))
      throw new Error(`Stage must be one of: ${stages.join(", ")}.`);
    const workspace = await getWorkspace();
    const account = workspace.accounts.find((item) => item.id === accountId);
    if (!account) throw new Error("Account not found.");
    account.stage = options.stage as (typeof stages)[number];
    await saveWorkspace(workspace);
    console.log(`Set ${account.name} to ${account.stage}.`);
  });
targets
  .command("approve <ids...>")
  .option("--owner <owner>", "Assign an owner while approving")
  .description("Founder-qualify explicit company or person target ids")
  .action(async (ids: string[], options: { owner?: string }) => {
    const selected = new Set(ids);
    let approved = 0;
    await updateWorkspace((workspace) => {
      const accountIds = new Set(
        workspace.people
          .filter((person) => selected.has(person.id))
          .map((person) => person.accountId),
      );
      for (const account of workspace.accounts)
        if (selected.has(account.id) || accountIds.has(account.id)) {
          account.stage = "qualified";
          if (options.owner) account.owner = options.owner.trim().slice(0, 100);
          audit(
            workspace,
            "target.qualify",
            "account",
            account.id,
            options.owner ?? "Founder approved",
          );
          approved += 1;
        }
    }, "CLI target approval");
    if (!approved)
      throw new Error("No matching targets were found; nothing was approved.");
    console.log(
      `Approved ${approved} target account${approved === 1 ? "" : "s"}.`,
    );
  });
const contacts = program
  .command("contacts")
  .description("Verify and export sourced contact channels");
contacts
  .command("export")
  .option("--format <format>", "csv or json", "csv")
  .option("--file <file>", "output file", "public-contacts.csv")
  .description("Export public contacts with provenance")
  .action(async (options: { format: string; file: string }) => {
    if (!["csv", "json"].includes(options.format))
      throw new Error("Format must be csv or json.");
    const workspace = await getWorkspace();
    const csv = (value: unknown) =>
      `"${String(value ?? "").replaceAll('"', '""')}"`;
    const output =
      options.format === "json"
        ? JSON.stringify(workspace.contactChannels, null, 2)
        : [
            [
              "id",
              "account_id",
              "person_id",
              "type",
              "value",
              "origin",
              "provider",
              "provider_record_id",
              "verification",
              "review_status",
              "source_url",
              "source_excerpt",
              "observed_at",
              "confidence",
            ]
              .map(csv)
              .join(","),
            ...workspace.contactChannels.map((item) =>
              [
                item.id,
                item.accountId,
                item.personId,
                item.kind,
                item.value,
                item.originType,
                item.provider,
                item.providerRecordId,
                item.verification,
                item.reviewStatus,
                item.sourceUrl,
                item.sourceExcerpt,
                item.observedAt,
                item.confidence,
              ]
                .map(csv)
                .join(","),
            ),
          ].join("\n");
    await writeFile(path.resolve(options.file), output);
    console.log(`Exported ${options.file}.`);
  });
contacts
  .command("verify <ids...>")
  .option("--approve", "Approve a contact after a successful verified result")
  .description(
    "Verify explicit email contact ids with Hunter; never guesses missing contacts",
  )
  .action(async (ids: string[], options: { approve?: boolean }) => {
    const workspace = await getWorkspace();
    const channels = ids.map((channelId) =>
      workspace.contactChannels.find((item) => item.id === channelId),
    );
    if (channels.some((item) => !item))
      throw new Error("One or more contact ids were not found.");
    const results: Array<{
      id: string;
      value: string;
      verification: string;
      confidence: number;
    }> = [];
    for (const channel of channels) {
      if (!channel || !/email/.test(channel.kind))
        throw new Error(
          `Contact ${channel?.id ?? "unknown"} is not an email channel.`,
        );
      const result = await verifyEmail(channel.value);
      await updateWorkspace((current) => {
        const target = current.contactChannels.find(
          (item) => item.id === channel.id,
        );
        if (!target)
          throw new Error("Contact point disappeared during verification.");
        target.verification = result.verification;
        target.confidence = Math.max(target.confidence, result.confidence);
        if (options.approve && result.verification === "verified")
          approveContact(current, target.id, true);
        audit(
          current,
          "contact.verified",
          "contact_channel",
          target.id,
          `${result.verification} via Hunter`,
        );
      }, `CLI verified contact ${channel.id}`);
      results.push({
        id: channel.id,
        value: channel.value,
        verification: result.verification,
        confidence: result.confidence,
      });
    }
    console.table(results);
  });
program
  .command("outreach")
  .command("approve <messageId>")
  .description("Approve a clear, evidence-linked outreach draft")
  .action(async (messageId: string) => {
    const workspace = await getWorkspace();
    const message = workspace.messages.find((item) => item.id === messageId);
    if (!message) throw new Error("Message not found.");
    if (message.claimRisk !== "clear" || !message.evidenceIds.length)
      throw new Error("Message must be clear and evidence-linked.");
    message.status = "approved";
    message.approvedAt = new Date().toISOString();
    await saveWorkspace(workspace);
    console.log(`Approved ${messageId}.`);
  });
const specAi = program
  .command("spec-ai")
  .description("Ask the workspace-isolated GTM intelligence operator");
specAi
  .command("ask <prompt...>")
  .option(
    "--thread <id>",
    "Continue an existing thread in the active workspace",
  )
  .option("--context <mode>", "workspace, tab, or selection", "workspace")
  .option("--ref-type <type>", "Context reference type for tab or selection")
  .option("--ref-id <id>", "Context reference id for tab or selection")
  .option(
    "--custom <connection-id>",
    "Override with a tested custom model connection",
  )
  .option("--provider <provider>", "Override with a built-in provider")
  .option("--model <model>", "Override built-in model id")
  .option("--json", "Print answer, citations, and pending proposal as JSON")
  .description("Ask a cited question or request a preview-only workflow update")
  .action(
    async (
      promptParts: string[],
      options: {
        thread?: string;
        context: string;
        refType?: string;
        refId?: string;
        custom?: string;
        provider?: string;
        model?: string;
        json?: boolean;
      },
    ) => {
      const workspace = await getWorkspace();
      if (!(specAiContextModes as readonly string[]).includes(options.context))
        throw new Error(
          `Context must be one of: ${specAiContextModes.join(", ")}.`,
        );
      if (options.custom && (options.provider || options.model))
        throw new Error(
          "Use either --custom or a built-in --provider/--model override.",
        );
      let thread = options.thread ? getSpecAiThread(options.thread) : undefined;
      if (options.thread && !thread)
        throw new Error("Spec AI thread not found.");
      if (thread && thread.workspaceId !== workspace.id)
        throw new Error(
          "That Spec AI thread belongs to another workspace. Switch workspaces before continuing it.",
        );
      if (!thread) {
        const contextMode = options.context as SpecAiContextMode;
        if (contextMode !== "workspace" && (!options.refType || !options.refId))
          throw new Error(
            "Tab and selection contexts require --ref-type and --ref-id.",
          );
        const prompt = promptParts.join(" ").trim();
        thread = createSpecAiThread({
          workspaceId: workspace.id,
          title: prompt.slice(0, 100),
          contextMode,
          contextRefType: options.refType,
          contextRefId: options.refId,
        });
      }
      let modelSelection: SpecAiModelSelection | undefined;
      if (options.custom)
        modelSelection = { kind: "custom", connectionId: options.custom };
      else if (options.provider || options.model) {
        const provider = options.provider ?? workspace.selectedProvider;
        if (!(providerNames as readonly string[]).includes(provider))
          throw new Error(
            `Provider must be one of: ${providerNames.join(", ")}.`,
          );
        modelSelection = {
          kind: "builtin",
          provider: provider as ProviderName,
          model: options.model ?? workspace.selectedModel,
        };
      }
      const result = await runSpecAiMessage({
        threadId: thread.id,
        content: promptParts.join(" "),
        modelSelection,
      });
      if (options.json)
        console.log(
          JSON.stringify({ threadId: thread.id, ...result }, null, 2),
        );
      else {
        console.log(result.answer);
        console.log(`\nThread: ${thread.id}`);
        if (result.proposal)
          console.log(
            `Proposal pending review: ${result.proposal.id} (${result.proposal.actionType}). Nothing was applied.`,
          );
      }
    },
  );
program
  .command("doctor")
  .description(
    "Report database, migrations, providers, research, Gmail, limits, and blocked actions",
  )
  .action(async () => {
    const workspace = await getWorkspace();
    const [store, providers, brave, dataConnections, researchPolicy] =
      await Promise.all([
        doctorStore(),
        getPublicConnections(),
        braveConfigured(),
        listDataConnections(),
        getResearchPolicy(workspace.id),
      ]);
    const customModels = listCustomModelConnections();
    const readiness = calculateResearchReadiness({ policy: researchPolicy, selectedProvider: workspace.selectedProvider, selectedModelConnectionId: workspace.selectedModelConnectionId, providers, customModels, dataConnections });
    const blocked: string[] = [];
    if (!workspace.documents.length)
      blocked.push("Upload a Company Spec before building product truth.");
    if (!readiness.ready && readiness.action) blocked.push(readiness.action);
    if (!workspace.gmail?.email)
      blocked.push(
        "Connect a verified Gmail sender before sequence activation.",
      );
    if (workspace.outboundStopped)
      blocked.push("Global emergency stop is active.");
    const recentJobs = listDiscoveryJobs(undefined, 5, workspace.id).map(
      (job) => ({
        id: job.id,
        status: job.status,
        stage: job.stage,
        error: job.errorMessage,
      }),
    );
    console.log(
      JSON.stringify(
        {
          ok:
            store.integrity === "ok" &&
            store.schemaVersion === store.latestSchemaVersion,
          store,
          workspace: {
            id: workspace.id,
            name: workspace.workspaceName,
            company: workspace.companyName,
          },
          modelProviders: providers,
          customModels,
          dataConnections,
          braveConfigured: brave,
          research: {
            policy: researchPolicy,
            ...readiness,
          },
          discovery: {
            recentJobs,
            running: recentJobs.filter(
              (job) => !terminalJobStatuses.has(job.status),
            ).length,
          },
          gmail: {
            connected: Boolean(workspace.gmail?.email),
            email: workspace.gmail?.email,
            lastSyncedAt: workspace.gtmSettings.gmailLastSyncedAt,
          },
          senderLimits: {
            defaultDailyNewRecipients: 30,
            perDomainDefault: 3,
            emergencyStop: workspace.outboundStopped,
          },
          campaigns: workspace.campaigns.map((item) => ({
            id: item.id,
            name: item.name,
            status: item.status,
          })),
          blocked,
        },
        null,
        2,
      ),
    );
  });
program
  .command("export")
  .option("--format <format>", "markdown, json, or csv", "markdown")
  .description("Export the current Market Spec")
  .action(async (options) => {
    const workspace = await getWorkspace();
    const format = options.format;
    const output =
      format === "json"
        ? JSON.stringify(workspace, null, 2)
        : format === "csv"
          ? [
              "account,domain,score",
              ...workspace.accounts.map(
                (account) =>
                  `${account.name},${account.domain},${account.fitScore}`,
              ),
            ].join("\n")
          : `# ${workspace.marketSpec?.title ?? "TractionSpec Market Spec"}\n\n## Objective\n${workspace.objective}\n\n## Wedge\n${workspace.marketSpec?.wedge.segment ?? "Build the Market Spec first."}\n`;
    const filename = `market-spec.${format === "markdown" ? "md" : format}`;
    await writeFile(path.join(process.cwd(), filename), output);
    console.log(`Exported ${filename}.`);
  });

program.parseAsync().catch((error) => {
  console.error(`tspec: ${error.message}`);
  process.exitCode = 1;
});
