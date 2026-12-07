#!/usr/bin/env node
'use strict';

/**
 * 批量上传图片到微信素材库，输出 media_id 和 mmbiz URL（给图文卡片流程用）
 *
 * 用法：
 *   node scripts/upload-image.js --image=photos/1.jpg --image=photos/2.jpg
 *   node scripts/upload-image.js --dir=photos            # 上传目录里全部图片（按文件名排序）
 *
 * 说明：
 *   - 走永久素材接口（material/add_material）：返回的 URL 可直接插入正文，
 *     media_id 可用作草稿封面 thumb_media_id
 *   - 按文件内容 hash 缓存，同一张图重复运行不会重复上传
 *   - 微信只认 jpg/png/gif/bmp；webp 会直接报错，请先转格式
 */

const fs = require('fs');
const path = require('path');
const { loadWechatEnv } = require('../lib/env');
const wechat = require('../lib/wechat');
const { notifyFailure } = require('../lib/notify');

const IMAGE_EXT = /\.(jpe?g|png|gif|bmp)$/i;

function collectImages() {
  const images = [];
  for (const v of process.argv) {
    if (v.startsWith('--image=')) images.push(v.slice(8));
    if (v.startsWith('--dir=')) {
      const dir = v.slice(6);
      const files = fs.readdirSync(dir)
        .filter(name => IMAGE_EXT.test(name))
        .sort()
        .map(name => path.join(dir, name));
      images.push(...files);
    }
  }
  return images;
}

async function main() {
  const envFile = loadWechatEnv();
  if (!envFile) throw new Error('找不到公众号凭证文件（config/wechat-mp.env 或 WECHAT_MP_ENV）');

  const images = collectImages();
  if (!images.length) {
    console.error('用法: node scripts/upload-image.js --image=a.jpg [--image=b.jpg ...] 或 --dir=photos');
    process.exit(1);
  }

  const results = [];
  for (const image of images) {
    console.error(`📤 上传 ${image} ...`);
    const uploaded = await wechat.uploadCover(image); // 永久素材 + hash 缓存
    console.error(uploaded.cached ? '   命中缓存，跳过上传' : '   上传完成');
    results.push({ source: image, mediaId: uploaded.mediaId, url: uploaded.url, cached: uploaded.cached });
  }

  console.log(JSON.stringify({ ok: true, count: results.length, images: results }, null, 2));
}

main().catch(async err => {
  const message = err.message || String(err);
  console.error(JSON.stringify({ ok: false, error: message }));
  try {
    await notifyFailure('公众号图片上传失败', `upload-image.js 报错：\n${message}`);
  } catch {}
  process.exit(1);
});
