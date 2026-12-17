import { Client, isFullPageOrDatabase, APIErrorCode, APIResponseError } from "@notionhq/client";
import { PageObjectResponse, DatabaseObjectResponse } from "@notionhq/client/build/src/api-endpoints";
import { collectPaginatedAPI } from "@notionhq/client/build/src/helpers";
import { isHTTPResponseError } from "@notionhq/client/build/src/errors";
import * as core from '@actions/core';
import Bottleneck from 'bottleneck';
import slugify from '@sindresorhus/slugify'

const limiter = new Bottleneck({
  maxConcurrent: 3,
  minTime: 333,
});

export interface NotionTreeNode {
  id: string;
  type: "page" | "database";
  title: string;
  title_slug: string;
  created_time: string;
  last_edited_time: string;
  filePath: string;
  parentId: string | null;
  children: NotionTreeNode[];
}

function canRetry(error: unknown): boolean {
  return isHTTPResponseError(error) && [429, 500, 503, 529].includes(error.status);
}

export async function withRetry<T>(operation: () => Promise<T>, maxRetries: number): Promise<T> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= maxRetries || !canRetry(error)) throw error;

      const jitter = Math.random() * 1000;

      if (APIResponseError.isAPIResponseError(error) && error.code === APIErrorCode.RateLimited) {
        const headers = error.headers as { get(name: string): string | null };
        const retryAfter = parseInt(headers.get('retry-after') ?? '5');
        await new Promise(resolve => setTimeout(resolve, retryAfter * 1000 + jitter));
      } else {
        const backoffDelay = Math.min(1000 * Math.pow(2, attempt), 30000);
        await new Promise(resolve => setTimeout(resolve, backoffDelay + jitter));
      }
    }
  }
  throw new Error('Max retries exceeded');
}

export function flattenTree(nodes: NotionTreeNode[]): (NotionTreeNode & { hasChildren: boolean })[] {
  return nodes.flatMap(node => [
    { ...node, hasChildren: node.children.length > 0 },
    ...flattenTree(node.children)
  ]);
}

/*!
 * Begin code adapted from NotionNext (https://github.com/notionnext-org/NotionNext, commit 031b4b0a):
 * convertFileCdnUrl (lib/db/notion/convertFileCdnUrl.js),
 * isNotionHostedFileUrl and the notion.so/signed URL format (lib/db/notion/getPostBlocks.js).
 *
 * Copyright (c) 2021-present, tangly1024
 * SPDX-License-Identifier: MIT
 */

const FILE_CDN_HOSTNAME = /^file\.notion\.(?:com|so)$/i;

function convertFileCdnUrl(source: string): string | null {
  if (typeof source !== 'string') return null;
  try {
    const url = new URL(source);
    if (!FILE_CDN_HOSTNAME.test(url.hostname)) return null;
    const parts = url.pathname.split('/');
    if (parts.length < 6 || parts[1] !== 'f' || parts[2] !== 'f') return null;
    const attachmentId = parts[4];
    const fileName = parts.slice(5).join('/');
    if (!attachmentId || !fileName) return null;
    return `attachment:${attachmentId}:${decodeURIComponent(fileName)}`;
  } catch {
    return null;
  }
}

function isNotionHostedFileUrl(source: string): boolean {
  try {
    const hostname = new URL(source).hostname;
    return (
      hostname === 'secure.notion-static.com' ||
      hostname === 'file.notion.com' ||
      hostname === 'file.notion.so' ||
      /^prod-files-secure(?:-[a-z0-9]+)?\.s3[.-]/.test(hostname)
    );
  } catch {
    return false;
  }
}

export function toNotionProxyUrl(url: string, blockId: string): string {
  const source = convertFileCdnUrl(url) ?? url.split('?')[0];
  if (
    source.startsWith('attachment') ||
    isNotionHostedFileUrl(source) ||
    source.indexOf('amazonaws.com') > 0
  ) {
    return `https://notion.so/signed/${encodeURIComponent(source)}?table=block&id=${blockId}&cache=v2`;
  }
  return url;
}

// End of code adapted from NotionNext.

function getTitle(page: PageObjectResponse | DatabaseObjectResponse): string {
  let plain_title = "";
  if (page.object === "page") {
    const titleProp = Object.values(page.properties).find(p => p.type === "title");
    plain_title = titleProp?.title.map(t => t.plain_text).join("") || "";
  } else {
    plain_title = page.title.map(t => t.plain_text).join("");
  }
  return plain_title || `untitled-${page.id.slice(0, 8)}`;
}

function sortChildrenByCreated(nodes: NotionTreeNode[]) {
  nodes.sort((a, b) =>
    a.created_time.localeCompare(b.created_time) || a.id.localeCompare(b.id)
  );
  for (const node of nodes) sortChildrenByCreated(node.children);
}

function assignFilePaths(nodes: NotionTreeNode[], parentPath = "") {
  const usedSlugs = new Set<string>();
  for (const node of nodes) {
    let slug = node.title_slug;
    if (usedSlugs.has(slug)) {
      let n = 1;
      while (usedSlugs.has(`${node.title_slug}-${n}`)) n++;
      slug = `${node.title_slug}-${n}`;
    }
    usedSlugs.add(slug);
    node.filePath = parentPath ? `${parentPath}/${slug}` : `/${slug}`;
    assignFilePaths(node.children, node.filePath);
  }
}

export async function fetchNotionTree(notion: Client, maxRetries: number): Promise<NotionTreeNode[]> {
  const AncestorCache = new Map<string, string | null>();

  async function resolveAncestor(parentId: string, parentType: string): Promise<string | null> {
    if (parentType === "page_id" || parentType === "database_id") {
      return parentId;
    }

    if (parentType === "workspace") {
      return null;
    }

    if (parentType === "block_id") {
      if (AncestorCache.has(parentId)) {
        return AncestorCache.get(parentId)!;
      }

      try {
        const block = await limiter.schedule(async () => {
          return await withRetry(() => notion.blocks.retrieve({ block_id: parentId }), maxRetries);
        });

        if (!("parent" in block)) {
          AncestorCache.set(parentId, null);
          return null;
        }

        const ancestorId = await resolveAncestor(
          // @ts-ignore
          block.parent[block.parent.type],
          block.parent.type
        );

        AncestorCache.set(parentId, ancestorId);
        return ancestorId;
      } catch (error) {
        if (APIResponseError.isAPIResponseError(error) && [APIErrorCode.ObjectNotFound, APIErrorCode.RestrictedResource].includes(error.code)) {
          AncestorCache.set(parentId, null);
          return null;
        } else {
          throw error;
        }
      }
    }

    if (parentType === "data_source_id") {
      if (AncestorCache.has(parentId)) {
        return AncestorCache.get(parentId)!;
      }

      try {
        // Remove 'any' once @notionhq/client types are updated
        const dataSource = await limiter.schedule(async () => {
          // @ts-ignore
          return await withRetry(() => notion.dataSources.retrieve({ data_source_id: parentId }), maxRetries);
        }) as any;

        if (!("parent" in dataSource)) {
          AncestorCache.set(parentId, null);
          return null;
        }

        const ancestorId = await resolveAncestor(
          // @ts-ignore
          dataSource.parent[dataSource.parent.type],
          dataSource.parent.type
        );

        AncestorCache.set(parentId, ancestorId);
        return ancestorId;
      } catch (error) {
        if (APIResponseError.isAPIResponseError(error) && [APIErrorCode.ObjectNotFound, APIErrorCode.RestrictedResource].includes(error.code)) {
          AncestorCache.set(parentId, null);
          return null;
        } else {
          throw error;
        }
      }
    }

    return null;
  }

  const rawResults = await collectPaginatedAPI(
    async (args) => {
      return await withRetry(() => notion.search(args), maxRetries);
    },
    {}
  );

  const pages = rawResults.filter(isFullPageOrDatabase);

  const nodeMap = new Map<string, NotionTreeNode>();

  for (const page of pages) {
    const title = getTitle(page);
    const title_slug = slugify(title, { lowercase: true, separator: '-', transliterate: false, preserveLeadingUnderscore: true });

    nodeMap.set(page.id, {
      id: page.id,
      type: page.object as "page" | "database",
      title: title,
      title_slug: title_slug,
      filePath: "",
      created_time: page.created_time,
      last_edited_time: page.last_edited_time,
      parentId: null,
      children: [],
    });
  }

  await Promise.all(pages.map(async (page) => {
    // @ts-ignore
    const rawParentId = page.parent[page.parent.type];
    const parentType = page.parent.type;

    const resolvedParentId = await resolveAncestor(rawParentId, parentType);

    nodeMap.set(page.id, {
      ...nodeMap.get(page.id)!,
      parentId: resolvedParentId,
    });
  }));

  const rootNodes: NotionTreeNode[] = [];

  for (const node of Array.from(nodeMap.values())) {
    if (node.parentId && nodeMap.has(node.parentId)) {
      const parentNode = nodeMap.get(node.parentId)!;
      parentNode.children.push(node);
    } else {
      rootNodes.push(node);
    }
  }

  sortChildrenByCreated(rootNodes);
  assignFilePaths(rootNodes);
  return rootNodes;
}

export function getOptionalString(name: string) {
  const val = core.getInput(name);
  return val !== '' ? val : undefined;
}

export function getOptionalBoolean(name: string): boolean | undefined {
  const val = core.getInput(name);
  return val ? core.getBooleanInput(name) : undefined;
}

export function getOptionalNumber(name: string) {
  const val = core.getInput(name);
  return val !== '' ? parseInt(val, 10) : undefined;
}