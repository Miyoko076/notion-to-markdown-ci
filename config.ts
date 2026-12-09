export interface ActionConfig {
  /**
   * Maximum number of retries for failed API requests.
   * @default 6
   */
  notionMaxRetries: number;

  /**
   * Whether to include YAML frontmatter in the output markdown.
   * When enabled, all Notion page properties are included automatically.
   * Disable if you're using include_relative or similar patterns
   * where frontmatter lives in a parent HTML file.
   * @default false
   */
  frontmatter: boolean;

  /**
   * Whether to include `id`, `created`, and `updated` metadata fields
   * in the frontmatter. Has no effect if `frontmatter` is false.
   * @default true
   */
  frontmatter_DefaultMetadata: boolean;

  /**
   * Whether to download Notion-hosted media files (images, videos, files, PDFs).
   * - true: download media files and reroute their links in the exported markdown files.
   * - false: use Notion's S3 URLs instead of downloading media files.
   *   They expire after about an hour; see `mediadownload_UrlProxy` to keep them valid.
   * External (non-Notion) URLs are always kept as-is.
   * @default true
   */
  mediadownload: boolean;

  /**
   * Name of the subdirectory inside `outputDir` for downloaded media files.
   * Has no effect if `mediadownload` is false.
   * @default 'assets'
   */
  mediadownload_DirName: string;

  /**
   * Directory of notion-to-md's media download records from a previous run.
   * Setting this skips downloading media that was downloaded before and has not changed.
   * After each run, a `.notion-to-md` folder is saved under `outputDir`, backup its
   * `media` folder and pass it to this input on the next run.
   * Has no effect if `mediadownload` is false.
   * @default undefined (off)
   * @example './data/media-cache'
   */
  mediadownload_CacheDir?: string;

  /**
   * Whether to wrap Notion's S3 URLs with Notion's proxy (https://www.notion.so/image/...)
   * so links stay valid. Works only for pages published to the web.
   * Has no effect if `mediadownload` is true.
   * @default false
   */
  mediadownload_UrlProxy: boolean;

  /**
   * Whether to render video and embed blocks as HTML elements.
   * - true: YouTube/Vimeo/embeds -> <iframe>, other videos -> <video>
   * - false: markdown hyperlink [caption](url)
   * Only changes the output; it does not change what gets downloaded.
   * Disable for SSGs that don't support JSX/HTML in markdown,
   * or when you want to handle embeds with your own shortcodes.
   * @default true
   */
  embedVideoHtml: boolean;

  /**
   * Root directory for all output files.
   * Markdown files will be written relative to this path,
   * mirroring the Notion workspace tree structure.
   * @default './'
   * @example './output' for local testing to avoid mixing with source files
   */
  outputDir: string;

  /**
   * Whether to also save each page's block tree as `<page>.json` next to its `.md`.
   * @default false
   */
  outputBackupBlockTree: boolean;
}

export const CONFIG_DEFAULTS: ActionConfig = {
  notionMaxRetries: 6,
  frontmatter: false,
  frontmatter_DefaultMetadata: true,
  mediadownload: true,
  mediadownload_DirName: 'assets',
  mediadownload_UrlProxy: false,
  embedVideoHtml: true,
  outputDir: './',
  outputBackupBlockTree: false,
};

/**
 * Merges user-provided config with defaults.
 */
export function resolveConfig(partial: Partial<ActionConfig>): ActionConfig {
  const resolved = { ...CONFIG_DEFAULTS };
  for (const key in partial) {
    const k = key as keyof ActionConfig;
    if (partial[k] !== undefined) {
      // @ts-ignore
      resolved[k] = partial[k];
    }
  }
  return resolved;
}