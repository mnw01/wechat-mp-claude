#!/usr/bin/env node
'use strict';

// 健康检查：验证公众号凭证 + IP 白名单。定时任务跑正式流程前先跑这个。
const { loadWechatEnv } = require('../lib/env');
const { getAccessToken } = require('../lib/wechat');

(async () => {
  const envFile = loadWechatEnv();
  if (!envFile) {
    console.error(JSON.stringify({ ok: false, error: '找不到凭证文件（config/wechat-mp.env 或 WECHAT_MP_ENV）' }));
    process.exit(1);
  }
  try {
    await getAccessToken();
    console.log(JSON.stringify({ ok: true, envFile }));
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err.message || String(err) }));
    process.exit(1);
  }
})();
