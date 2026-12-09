import fs from 'fs/promises';
import path from 'path';
import { Client } from '@notionhq/client';
import { NotionConverter } from 'notion-to-md';
import { PageReferenceManifestManager } from 'notion-to-md/utils';
import { PageReferenceEntryType } from 'notion-to-md/types';
import prettier from 'prettier';
import * as core from '@actions/core';

import {
  fetchNotionTree,
  flattenTree,
  NotionTreeNode,
  withRetry,
  getOptionalString,
  getOptionalBoolean,
  getOptionalNumber
} from './modules.js';

import {
  customAnnotationTransformers,
  customPropertyTransformers,
  customBlockTransformers
} from './transformer.js';

import { SpacedMDXRenderer } from './renderer.js';

import { resolveConfig } from './config.js';

async function run(): Promise<void> {
  try {
    const config = resolveConfig({
      notionMaxRetries: getOptionalNumber('notionMaxRetries'),
      outputDir: getOptionalString('outputDir'),
      mediadownload_DirName: getOptionalString('mediadownload_DirName'),
      frontmatter: getOptionalBoolean('frontmatter'),
      frontmatter_DefaultMetadata: getOptionalBoolean('frontmatter_DefaultMetadata'),
      embedVideoHtml: getOptionalBoolean('embedVideoHtml'),
    });

    const token = core.getInput('notionToken', { required: true });

    const notionClient = new Client({ auth: token });

    core.info('Fetching Notion workspace...');
    const notionTree = await fetchNotionTree(notionClient, config.notionMaxRetries);

    core.info('Building page reference manifest...');
    const manager = new PageReferenceManifestManager();
    await manager.initialize();
    function BuildManifest(nodes: NotionTreeNode[]) {
      for (const node of nodes) {
        manager.updateEntry(node.id, {
          url: node.filePath,
          source: PageReferenceEntryType.PROPERTY,
          lastUpdated: node.last_edited_time,
        });
        BuildManifest(node.children);
      }
    }
    BuildManifest(notionTree);
    await manager.save();

    const notionArray = flattenTree(notionTree);

    const blockTransformers = { ...customBlockTransformers };
    if (!config.embedVideoHtml) {
      delete blockTransformers.video;
      delete blockTransformers.embed;
    }

    core.info('Starting Notion workspace conversion...');
    for (const node of notionArray) {
      if (node.type === 'page') {
        await core.group(`Converting Page: ${node.filePath} ...`, async () => {
          core.info(`Converting Page: ${node.filePath} ...`);
          const renderer = new SpacedMDXRenderer({
            frontmatter: config.frontmatter && {
              defaults: config.frontmatter_DefaultMetadata
                ? {
                    id: node.id,
                    created: node.created_time,
                    updated: node.last_edited_time,
                  }
                : {}
            }})
            .createAnnotationTransformers(customAnnotationTransformers)
            .createPropertyTransformers(customPropertyTransformers)
            .createBlockTransformers(blockTransformers)
            .applyBlockLayout();

          const converter = new NotionConverter(notionClient)
            .configureFetcher({ fetchPageProperties: true, maxRequestsPerSecond: 3 })
            .withRenderer(renderer)
            .withPageReferences({
              // urlPropertyNameNotion is required by the API but not used here
              urlPropertyNameNotion: '__dummy__',
              // Skip URL parsing
              transformUrl: (url) => url,
            })
            .downloadMediaTo({
              outputDir: path.join(config.outputDir, config.mediadownload_DirName),
              preserveExternalUrls: true,
              transformPath: (localPath) => `/${config.mediadownload_DirName}/${path.basename(localPath)}`,
            });
        
          const { content: rawConvertedPage } = await withRetry(() => converter.convert(node.id), config.notionMaxRetries);
          const convertedPage = await prettier.format(rawConvertedPage, { parser: 'markdown' });
          const outPath = path.join(config.outputDir, `${node.filePath}.md`);

          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, convertedPage, 'utf-8');
        });
      }
    }
    core.info('Notion workspace conversion completed.');

  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    core.setFailed(`Action failed: ${message}`);
    return;
  }
}

run();