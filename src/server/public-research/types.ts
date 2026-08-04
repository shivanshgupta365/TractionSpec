export type NativeSearchProvider = "openai" | "anthropic" | "gemini";

export type NativeSearchCitation = {
  provider: NativeSearchProvider;
  query: string;
  url: string;
  title: string;
  excerpt: string;
  observedAt: string;
};

export type NativeSearchResult = {
  provider: NativeSearchProvider;
  model: string;
  query: string;
  answer: string;
  citations: NativeSearchCitation[];
  searchQueries: string[];
  usage: { inputTokens?: number; outputTokens?: number; searchRequests?: number };
};

export type PublicContactObservation = {
  kind: "company_email" | "public_email" | "company_phone" | "direct_phone" | "social" | "contact_form";
  value: string;
  sourceUrl: string;
  sourceExcerpt: string;
  observedAt: string;
  confidence: number;
  personName?: string;
};

export type PublicPersonObservation = {
  name: string;
  role?: string;
  profileUrl?: string;
  sourceUrl: string;
  sourceExcerpt: string;
  observedAt: string;
  confidence: number;
};

export type CrawledPublicPage = {
  url: string;
  title: string;
  excerpt: string;
  contentType: string;
  depth: number;
  fetchedAt: string;
  links: string[];
  contacts: PublicContactObservation[];
  people: PublicPersonObservation[];
};

export type PublicCrawlResult = {
  seeds: string[];
  pages: CrawledPublicPage[];
  contacts: PublicContactObservation[];
  people: PublicPersonObservation[];
  skipped: Array<{ url: string; reason: string }>;
  errors: Array<{ url: string; message: string }>;
  exhausted: boolean;
};
