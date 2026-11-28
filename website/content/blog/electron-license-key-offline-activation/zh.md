## 授权码的结构设计

授权码不是随意生成的字符串，而是一份自包含的凭证。推荐将其设计为 `base64url(payload) + '.' + base64url(signature)` 的格式，其中 `payload` 是 JSON 对象，包含 `licenseId`、`product`、`issuedAt`、`expiresAt`、`deviceHash`（可选，用于设备绑定）等字段。签名使用 Ed25519 算法，私钥仅保存在签发服务端，客户端内置公钥用于验签。

选择 Ed25519 而非 RSA 的原因在于：签名长度短（64 字节），验签速度快，且 Node.js 的 `crypto` 模块原生支持。签发时，服务端对 `payload` 的规范化 JSON 字符串（键排序后）进行签名，避免因字段顺序不同导致验签失败。

```js
// 签发端（Node.js）
const { sign, createPrivateKey } = require('crypto');
const privateKey = createPrivateKey(privatePem);
const payload = { licenseId, product, issuedAt, expiresAt, deviceHash };
const data = Buffer.from(JSON.stringify(payload));
const signature = sign(null, data, privateKey);
const licenseKey = `${data.toString('base64url')}.${signature.toString('base64url')}`;
```

客户端只需 `verify(null, data, publicKey, signature)` 即可验证完整性。注意 `data` 必须与签发时完全一致，建议在 payload 中增加 `version` 字段以便未来扩展。

## 设备绑定与离线激活流程

设备绑定是防止授权码被复制到多台机器的关键。在 Electron 中，可通过 `os.hostname()`、网卡 MAC 地址、CPU 型号、磁盘序列号等组合生成硬件指纹，再经 SHA-256 哈希得到 `deviceHash`。首次激活时，客户端将 `deviceHash` 与授权码中的 `deviceHash`（若存在）比对；若授权码未绑定设备，则将其写入本地 token 文件。

离线激活的典型流程是：用户输入授权码 → 客户端验签 → 检查 `expiresAt` 与 `deviceHash` → 生成含 `activatedAt` 的本地 token 文件（同样用 Ed25519 签名）→ 启动时读取 token 验签。token 文件应存放在 `app.getPath('userData')` 目录下，并使用文件锁防止多实例并发写入。

边界条件需注意：硬件指纹可能因驱动更新或外设变化而改变，建议允许 1-2 个字段的容错（如 MAC 地址列表取交集）。若 token 文件被删除，用户需重新激活；若被篡改，验签失败应引导重新激活。对于需要定期联网校验的场景，可在 token 中嵌入 `lastCheck` 时间，启动时若超过宽限期则要求联网。

## 启动验签与防篡改策略

Electron 应用启动时，主进程应在 `app.whenReady()` 之前完成授权校验。建议将校验逻辑封装为独立模块，返回 `{ valid: boolean, reason: string }`，便于在 UI 层展示具体错误（如“授权已过期”“设备不匹配”）。校验顺序为：读取 token 文件 → 解析并验签 → 检查 `expiresAt` 与 `deviceHash` → 检查系统时钟是否回拨（对比 token 中的 `lastCheck`）。

防篡改需从两个层面入手：一是保护公钥，避免被替换。可将公钥硬编码在源码中，并通过构建时的代码混淆增加逆向难度；二是保护 token 文件，除签名外可添加文件完整性校验（如 HMAC）。此外，Electron 的 `asar` 打包可防止简单解压修改，但并非安全边界，关键逻辑应在主进程执行，避免暴露给渲染进程。

一个常见的取舍是：是否在渲染进程中也进行校验？答案是否定的，渲染进程易被 DevTools 调试，所有安全决策必须放在主进程，并通过 IPC 传递结果。若校验失败，可显示激活窗口并阻止主窗口加载。

| 检查项 | 失败处理 | 备注 |
|--------|----------|------|
| 签名验证 | 拒绝启动，提示重新激活 | 公钥内置 |
| 过期时间 | 提示续费或进入只读模式 | 可设宽限期 |
| 设备哈希 | 提示设备不匹配，需解绑 | 允许容错 |
| 时钟回拨 | 记录异常，要求联网校验 | 防绕过过期 |

## 密钥管理与发布流程

签发私钥的安全是授权体系的根基。建议将私钥存储在硬件安全模块（HSM）或至少是服务端的加密环境中，禁止硬编码在客户端。签发服务应提供 API，接收订单信息后返回授权码，并记录签发日志以便审计。对于独立开发者，可使用云服务商的密钥管理服务（KMS）降低运维成本。

发布流程中，需确保客户端内置的公钥与签发服务使用的私钥配对。可通过构建时注入环境变量或配置文件的方式管理公钥，避免手动替换出错。若需轮换密钥，应在客户端支持多公钥验证（如公钥列表），并设置过渡期。

关于授权方案的选型，可参考[桌面软件授权方案](/use-cases/desktop-app-licensing/)中的对比；若想快速集成，[快速开始](/docs/quickstart/)提供了最小示例；JavaScript 开发者可查看[JS 接入示例](/docs/guides/javascript/)了解 SDK 用法。

## 错误处理与用户沟通

离线激活的失败原因需要清晰传达给用户，否则支持成本会显著上升。建议将错误码映射为友好文案，例如 `LICENSE_EXPIRED` 显示“授权已过期，请续费后重新激活”，`DEVICE_MISMATCH` 显示“此授权已绑定其他设备，请联系客服解绑”。同时，在激活窗口提供“复制诊断信息”按钮，便于用户反馈日志。

对于网络异常，应区分“可离线继续”与“必须联网”的场景。例如，首次激活必须联网（或通过离线请求文件），而日常启动在 token 有效期内可完全离线。若 token 即将过期（如剩余 7 天），可在启动时静默尝试联网续期，失败则提醒用户。
