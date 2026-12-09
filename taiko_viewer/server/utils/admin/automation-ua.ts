// Shared known-automation User-Agent rule. Used by log-based traffic statistics
// and by the visit beacon endpoint. No imports so it stays unit-testable.
//
// Besides generic words (bot/spider/crawl/...), it lists crawler and fetcher
// tokens that contain none of them, e.g. "meta-externalagent/1.1" or
// "facebookexternalhit/1.1". "+http(s)://" is the crawler convention for a
// contact URL in the UA and is never sent by browsers. Do not add bare words that
// also name real browsers (sogou, yandex, meta, preview, ...).
export const AUTOMATION_UA_PATTERN = new RegExp(
  [
    // Generic automation words and HTTP libraries.
    "bot|spider|crawl|headless|scan|zgrab|python|curl|wget|go-http-client|httpclient|libredtail|semrush",
    "^node(?:/|$)|undici|axios|okhttp|postman|phantomjs|slimerjs|puppeteer|playwright|selenium|webdriver",
    "lighthouse|pagespeed|prerender",
    // Meta.
    "meta-externalagent|meta-externalfetcher|meta-webindexer|facebookexternalhit|facebookcatalog",
    // Google fetchers without "bot".
    "googleother|google-inspectiontool|storebot-google|feedfetcher|mediapartners-google|apis-google",
    // AI assistants and search.
    "chatgpt-user|oai-searchbot|perplexity|claude-user|claude-searchbot|anthropic-ai|cohere-ai",
    // SEO, archiving and scraping tools.
    "diffbot|ia_archiver|scrapy|httrack|nutch|ahrefs|mj12|dataforseo|barkrowler",
    // Contact URL, e.g. "(+https://example.com/crawler)".
    "\\+https?://"
  ].join("|"),
  "i"
);

export const isAutomationUserAgent = (ua: string) => AUTOMATION_UA_PATTERN.test(ua);
