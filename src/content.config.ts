import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

/**
 * サイト全体の設定（src/content/site/settings.md）
 * 電話番号・住所・SNSリンク・開校日時などを1か所で管理します。
 */
const site = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/site' }),
  schema: z.object({
    siteName: z.string(),
    tagline: z.string(),
    description: z.string(),
    ctaLabel: z.string().default('無料教室体験実施中！'),
    phone: z.string(),
    phoneHours: z.string(),
    openDays: z.string(),
    openHours: z.string(),
    postalCode: z.string(),
    address: z.string(),
    accessNote: z.string(),
    parkingNote: z.string(),
    mapQuery: z.string().default('松江市役所'),
    instagramHandle: z.string(),
    instagramUrl: z.string(),
    lineUrl: z.string(),
    lineLabel: z.string().default('友だち追加で最新情報をお届け'),
    copyright: z.string(),
  }),
});

/**
 * 固定ページ（src/content/pages/*.md）
 * トップ・算数教室・落語教室・大人活塾・私たちについて・お問い合わせの文章を管理します。
 */
const pages = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/pages' }),
  schema: z.object({
    title: z.string(),
    subtitle: z.string().optional(),
    lead: z.string().optional(),
    bannerImage: z.string().optional(),
    bannerMascot: z.string().optional(),
    // トップページ専用フィールド
    heroSlides: z
      .array(
        z.object({
          image: z.string(),
          eyebrow: z.string().optional(),
          headline: z.string(),
          subcopy: z.string().optional(),
          link: z.string().optional(),
          linkLabel: z.string().optional(),
          badge: z.string().optional(),
        })
      )
      .optional(),
    aboutBadge: z.string().optional(),
    aboutTitle: z.string().optional(),
    aboutButtons: z
      .array(
        z.object({
          label: z.string(),
          href: z.string(),
        })
      )
      .optional(),
    // ページ内ショートカットボタン（算数教室・私たちについて等）
    quickLinks: z
      .array(
        z.object({
          label: z.string(),
          href: z.string(),
          color: z.enum(['mint', 'coral', 'blue', 'ochre', 'teal']).default('mint'),
        })
      )
      .optional(),
    // 講師紹介カード（私たちについてページ用）
    teachers: z
      .array(
        z.object({
          name: z.string(),
          ruby: z.string().optional(),
          role: z.string(),
          avatar: z.string().optional(),
          message: z.string(),
        })
      )
      .optional(),
  }),
});

/**
 * お知らせ・ブログ・寄席日記（src/content/news/*.md）
 * Markdownファイルを1つ追加するだけで、自動的に新着一覧・トップページに公開されます。
 */
const news = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/news' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    category: z.enum(['お知らせ', '算数教室', '落語教室', '寄席日記', '大人活塾']).default('お知らせ'),
    image: z.string().optional(),
    excerpt: z.string(),
    draft: z.boolean().default(false),
  }),
});

/**
 * 落語公演・教室イベント予定（src/content/events/*.md）
 */
const events = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/events' }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    dateText: z.string(),
    time: z.string(),
    venue: z.string(),
    address: z.string().optional(),
    fee: z.string().default('入場無料'),
    admission: z.enum(['一般入場可', '要申込', '関係者のみ']).default('一般入場可'),
    organizer: z.string().optional(),
    status: z.enum(['受付中', '開催予定', '終了']).default('開催予定'),
    summary: z.string(),
    draft: z.boolean().default(false),
  }),
});

/**
 * 大人活塾 講座・イベント記録（src/content/seminars/*.md）
 */
const seminars = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/seminars' }),
  schema: z.object({
    vol: z.number(),
    title: z.string(),
    dateText: z.string(),
    speaker: z.string(),
    target: z.string().default('どなたでも参加いただけます'),
    fee: z.string().default('無料（要申込）'),
    image: z.string().optional(),
    summary: z.string(),
    draft: z.boolean().default(false),
  }),
});

/**
 * よくあるご質問（src/content/faq/*.md）
 */
const faq = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/faq' }),
  schema: z.object({
    question: z.string(),
    order: z.number().default(99),
    category: z.string().default('教室全般'),
  }),
});

export const collections = {
  site,
  pages,
  news,
  events,
  seminars,
  faq,
};
