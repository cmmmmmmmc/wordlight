# 快速开始

不需要联网、不需要装任何依赖、不需要 git。

## 1. 解压

```bash
tar -xzf wordlight.tar.gz
cd wordlight
```

## 2. 启动

```bash
npm start
```

看到 `Wordlight → http://127.0.0.1:4173` 就成功了，用浏览器打开这个地址。

如果 4173 端口被占用，换一个：

```bash
PORT=5000 npm start
```

## 3. 试一下

点右侧「**载入示例（歌词 + 节拍音轨）**」，会自动载入示例歌词和一段 56 秒的节拍音轨，并跳到第一句。按播放键，就能看到歌词逐字高亮。

## 用自己的歌

- **音频**：把 mp3 拖进窗口，或点「本地文件」
- **歌词**：把 `.krc` / `.lrc` / `.txt` 拖进窗口，或直接粘贴到右侧输入框

酷狗加密的 `.krc` 文件可以直接拖进来，会自动解密。

## 不需要 Node 也能跑

这个应用是纯静态的，`serve.js` 只是为了避免 CORS 和 Range 请求问题才需要。如果你有别的静态服务器，用哪个都行，例如：

```bash
python3 -m http.server 4173
```

只要能从 `http://` 访问到 `index.html` 即可。注意：用 Python 自带的服务器时，拖动进度条可能失效（它不支持 Range 请求），`npm start` 没有这个问题。

## 出问题时

**端口被占用**：换端口 `PORT=5000 npm start`

**外链音频不能播放**：浏览器要求对方服务器允许跨域（CORS），这是浏览器的安全限制，跟这个工具无关。用本地文件没有这个限制。

**Node 版本太旧**：需要 Node 18 以上（用到了内置的 `DecompressionStream`）。`node -v` 查看。

## 可选：跑测试

```bash
npm test          # 15 个解析器单元测试，无需额外依赖
```

浏览器端到端测试需要额外装 puppeteer-core（`npm install`），且需要本机有 Chrome。
