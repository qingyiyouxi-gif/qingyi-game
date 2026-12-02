// 轻量聊天媒体模块：集中处理附件白名单、批量签名 URL 与 50 分钟缓存。
export function createDmMediaTools({ getSupabase, escapeHtml }) {
  const signedUrlCache = new Map();
  const SIGNED_URL_CACHE_MS = 50 * 60 * 1000;

  function renderDmAttachmentMarkup(attachments) {
    const paths = Array.isArray(attachments)
      ? attachments.filter(path => typeof path === "string" && (path.startsWith("dm/") || path.startsWith("groups/")))
      : [];
    if (!paths.length) return "";
    return `<div class="dm-attachments">${paths.slice(0, 4).map((path, index) => `<a class="dm-attachment-link" data-dm-attachment-path="${escapeHtml(path)}" href="#" target="_blank" rel="noopener noreferrer" aria-label="查看聊天图片 ${index + 1}"><span>图片 ${index + 1} · 正在加载</span></a>`).join("")}</div>`;
  }

  async function hydrateDmMessageAttachments(container) {
    const client = getSupabase?.();
    if (!container || !client?.storage) return;
    const links = [...container.querySelectorAll("[data-dm-attachment-path]")];
    const valid = [];
    for (const link of links) {
      const path = link.dataset.dmAttachmentPath || "";
      if (!/^(?:dm|groups)\/[0-9a-f-]+\/[0-9a-f-]+\/[a-z0-9._-]+\.(?:jpe?g|png|webp|gif)$/i.test(path)) {
        link.textContent = "图片路径无效";
        continue;
      }
      const cached = signedUrlCache.get(path);
      if (cached && cached.expiresAt > Date.now()) {
        link.href = cached.url;
        link.innerHTML = `<img src="${escapeHtml(cached.url)}" alt="聊天图片" loading="lazy" decoding="async">`;
      } else {
        valid.push({ link, path });
      }
    }
    if (!valid.length) return;

    const bucket = client.storage.from("qy-chat-media");
    const paths = [...new Set(valid.map(item => item.path))];
    try {
      const { data, error } = await bucket.createSignedUrls(paths, 3600);
      if (error) throw error;
      const byPath = new Map((data || []).map(item => [item.path, item.signedUrl]));
      for (const { link, path } of valid) {
        const url = byPath.get(path);
        if (!url) throw new Error("批量签名链接未返回完整");
        signedUrlCache.set(path, { url, expiresAt: Date.now() + SIGNED_URL_CACHE_MS });
        link.href = url;
        link.innerHTML = `<img src="${escapeHtml(url)}" alt="聊天图片" loading="lazy" decoding="async">`;
      }
    } catch {
      // 旧 Storage SDK 不支持批量签名时才逐项回退。
      await Promise.all(valid.map(async ({ link, path }) => {
        try {
          const { data, error } = await bucket.createSignedUrl(path, 3600);
          if (error || !data?.signedUrl) throw error || new Error("无法生成图片链接");
          signedUrlCache.set(path, { url: data.signedUrl, expiresAt: Date.now() + SIGNED_URL_CACHE_MS });
          link.href = data.signedUrl;
          link.innerHTML = `<img src="${escapeHtml(data.signedUrl)}" alt="聊天图片" loading="lazy" decoding="async">`;
        } catch {
          link.textContent = "图片暂时无法加载";
          link.classList.add("is-unavailable");
        }
      }));
    }
    if (signedUrlCache.size > 600) {
      for (const [key, value] of signedUrlCache) {
        if (value.expiresAt <= Date.now()) signedUrlCache.delete(key);
        if (signedUrlCache.size <= 400) break;
      }
    }
  }

  return { renderDmAttachmentMarkup, hydrateDmMessageAttachments };
}
