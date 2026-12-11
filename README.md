# notion-to-markdown-ci

A GitHub Action that converts your entire Notion workspace into Markdown files, preserving the page hierarchy as a local directory tree.

## Features

- Converts all pages in a connected Notion workspace to `.md` files
- Mirrors the Notion page tree as a directory structure
- Downloads and localizes media files (images, videos)
- Resolves internal Notion page links to relative file paths
- Optional frontmatter generation with page metadata
- Optional `<iframe>`/`<video>` embeds for YouTube, Vimeo, and local video blocks

## Required Setup

### 1. Create a Notion API token

Go to https://www.notion.so/my-integrations and sign in. Click **New connection**, choose **API token**, and copy the generated API token.

### 2. Give the connection access to your pages

Open the connection's **Content access** tab, click **Edit access**, and select the pages to convert.

You can also open a page in Notion and select **•••** → **Connections** → **Add connection**. Child pages inherit access from their parent.

### 3. Save the token as a GitHub secret

In the repository that will run this action, go to **Settings** → **Secrets and variables** → **Actions** and add a new repository secret named `NOTION_TOKEN` with the API token as its value. See [GitHub's guide on using secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) for details.

## Usage

### Inputs

| Input | Default | Description |
|---|---|---|
| `notionToken` | none | Required. Notion API token. Passing it from a secret is strongly recommended: `${{ secrets.NOTION_TOKEN }}`. |
| `notionMaxRetries` | `6` | Maximum number of retries for Notion API requests that fail with a rate limit or server error. |
| `frontmatter` | `false` | Whether to add YAML frontmatter to each markdown file. When enabled, all Notion page properties are included. |
| `frontmatter_DefaultMetadata` | `true` | Whether to add `id`, `created` and `updated` fields to the frontmatter. No effect if `frontmatter` is `false`. |
| `mediadownload` | `true` | Whether to download Notion-hosted media (images, videos, files, PDFs) and point their links to the local copies. If `false`, Notion's S3 URLs are kept, and they expire after about an hour. External URLs are always kept as-is. |
| `mediadownload_DirName` | `assets` | Name of the subdirectory inside `outputDir` for downloaded media. No effect if `mediadownload` is `false`. |
| `mediadownload_CacheDir` | none | Directory of media download records from a previous run. Media that was downloaded before and has not changed is skipped. Each run saves these records in `<outputDir>/.notion-to-md/media`: keep that folder and pass it here on the next run. No effect if `mediadownload` is `false`. |
| `mediadownload_UrlProxy` | `false` | Whether to wrap Notion's S3 URLs with Notion's file proxy so links stay valid. Works only for pages published to the web. No effect if `mediadownload` is `true`. |
| `embedVideoHtml` | `true` | Whether to render video and embed blocks as HTML elements: YouTube, Vimeo and embeds become `<iframe>`, other videos become `<video>`. If `false`, they become markdown links `[caption](url)`. Disable for static site generators that don't support HTML in markdown. |
| `outputDir` | `./` | Root directory for all output files. Markdown files are written here, mirroring the Notion page tree. |
| `outputBackupBlockTree` | `false` | Whether to also save each page's block tree as `<page>.json` next to its `.md` file. |

## Examples

### Minimal example

```yml
- uses: Miyoko076/notion-to-markdown-ci@main
  with:
    notionToken: ${{ secrets.NOTION_TOKEN }}
```

### Full example

```yml
name: Backup Notion workspace as markdown

on:
  schedule:
    - cron: '0 3 * * *'
  workflow_dispatch:

jobs:
  backup:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6

      - uses: Miyoko076/notion-to-markdown-ci@main
        with:
          notionToken: ${{ secrets.NOTION_TOKEN }}
          notionMaxRetries: '6'
          frontmatter: 'true'
          frontmatter_DefaultMetadata: 'true'
          mediadownload: 'true'
          mediadownload_DirName: 'media'
          mediadownload_CacheDir: './data/media-cache'
          mediadownload_UrlProxy: 'false'
          embedVideoHtml: 'true'
          outputDir: './docs'
          outputBackupBlockTree: 'true'

      - uses: actions/upload-artifact@v7
        with:
          name: docs
          path: ./docs
          include-hidden-files: true
```
