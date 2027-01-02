import { getCollection, getEntry } from 'astro:content';

export async function getSiteSettings() {
  const entry = await getEntry('site', 'settings');
  if (!entry) {
    throw new Error('src/content/site/settings.md が見つかりません。');
  }
  return entry.data;
}

export async function getPageContent(slug: string) {
  const entry =
    (await getEntry('pages', slug)) ?? (await getEntry('pages', `${slug}/index`));
  if (!entry) {
    throw new Error(`src/content/pages/${slug}.md が見つかりません。`);
  }
  return entry;
}

export async function getPublishedNews() {
  const all = await getCollection('news', ({ data }) => !data.draft);
  return all.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export async function getPublishedEvents() {
  const all = await getCollection('events', ({ data }) => !data.draft);
  return all.sort((a, b) => a.data.date.getTime() - b.data.date.getTime());
}

export async function getPublishedSeminars() {
  const all = await getCollection('seminars', ({ data }) => !data.draft);
  return all.sort((a, b) => b.data.vol - a.data.vol);
}

export async function getSortedFaqs() {
  const all = await getCollection('faq');
  return all.sort((a, b) => a.data.order - b.data.order);
}

export async function getYoseArchives() {
  const all = await getCollection('yose', ({ data }) => !data.draft);
  return all.sort((a, b) => b.data.order - a.data.order);
}

export function formatJapaneseDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}.${m}.${d}`;
}

export const categoryColors: Record<string, string> = {
  お知らせ: '#47a0a0',
  算数教室: '#e2805e',
  落語教室: '#d96b66',
  寄席日記: '#d97a4a',
  大人活塾: '#c79a2b',
};
