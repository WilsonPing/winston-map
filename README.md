# NINGNING&DOG

轻盈、零外部 CDN 依赖、专为国内 5G 手机访问优化的个人足迹地图与测距 PWA，部署于 GitHub Pages：

- **公网访问地址**：https://wilsonping.github.io/winston-map/
- **坐标系**：统一采用 **GCJ-02**（与高德标准/卫星底图 100% 对齐无偏移）
- **访问保护**：前端 SHA-256 哈希口令锁，解锁后记住当前设备，支持随时点击顶部锁图标重新锁定

## 主要特性

1. **零海外 CDN 依赖**：Leaflet 1.9.4 资源全部内置于 `vendor/leaflet/`，默认加载高德公开瓦片，支持一键切换「标准 / 卫星 / OSM」。
2. **足迹打卡与筛选**：支持按状态（全部 / 去过 / 想去）和分类（校园 / 美食 / 游玩 / 旅行 / 其他）筛选，底部可折叠清单支持一键飞到目标位置。
3. **两点测距**：支持点击地图任意两处或已标记足迹点，基于 Haversine 公式计算精确直线距离（`< 1 km` 显示 `m`，`>= 1 km` 显示 `km` 保留两位小数），并给出步行 / 骑行 / 驾车参考耗时。
4. **手机端快速记录**：点击「+ 标记」在地图选点填写信息，先暂存到本机 `localStorage`，并提供「复制给 Winston 同步」按钮。
5. **iPhone PWA 体验**：在 Safari 中点击「分享 → 添加到主屏幕」即可全屏秒开。

## 如何更新足迹数据

足迹数据保存在 `data/places.json`，与 Orca 侧栏插件 `local.winston-brief` 使用的 `/Users/wilson/.orca/winston-brief/places.json` 保持完全一致的数据格式：

```json
{
  "version": 1,
  "coordSystem": "GCJ-02",
  "siteUrl": "https://wilsonping.github.io/winston-map/",
  "updatedAt": "2026-12-16T20:15:00+08:00",
  "places": [
    {
      "id": "unnc-campus",
      "name": "宁波诺丁汉大学 (UNNC)",
      "status": "visited",
      "category": "校园",
      "lat": 29.8021,
      "lng": 121.5635,
      "date": "2026-09-01",
      "note": "示例点位 · 主校区日常"
    }
  ]
}
```

### 日常同步流程
1. 在手机端通过「+ 标记」新增地点后，点击「复制给 Winston 同步」将 JSON 发给 Winston；
2. Winston 或你本人将新条目同时写入：
   - `/Users/wilson/Projects/winston-map/data/places.json`
   - `/Users/wilson/.orca/winston-brief/places.json`
3. 在本仓库执行 `git add data/places.json && git commit -m "update places" && git push`，约 30 秒后 GitHub Pages 自动生效。

### 修改访问密码
计算新密码的 SHA-256 哈希值（例如 `printf '%s' '你的新密码' | shasum -a 256`），替换 `app.js` 中 `CONFIG.passwordHash` 并推送即可（源码中切勿写入明文密码）。

## 后续升级高德 JS API Key（真实路线规划）

`app.js` 已在 `window.WINSTON_MAP_CONFIG` 中预留了扩展位：

```js
const CONFIG = (window.WINSTON_MAP_CONFIG = {
  coordSystem: 'GCJ-02',
  amapKey: '', // 填入高德开放平台 Web 端 (JS API) Key
  ...
});
```

由于现有所有点位均已采用 **GCJ-02** 坐标系，后续在高德开放平台申请免费个人开发者 Key 后，只需填入 `amapKey` 并接入高德 REST/JS 路径规划接口（步行/骑行/驾车/公交），无需迁移任何历史坐标数据。
