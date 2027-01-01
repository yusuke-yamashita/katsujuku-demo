import { defineConfig } from 'astro/config';
import { remarkCjkBold } from './src/lib/remark-cjk-bold.mjs';

export default defineConfig({
  site: 'https://katsujuku.55ymzn.com',
  markdown: {
    remarkPlugins: [remarkCjkBold],
    shikiConfig: {
      theme: 'github-light',
    },
  },
});
