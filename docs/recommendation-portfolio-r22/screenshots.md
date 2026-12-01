# 页面截图

截图使用真实 Viewer Home Surface、`pages/tools/recommend.vue` 和共享组件，数据为交接包的 16 项合成样本。浏览器测试通过真实 H3 Portfolio 处理器读取，不连接生产 DB 或真实 Bot。外层仅使用隔离测试容器，未启动生产导航壳层；已有设计系统、字体与本仓库图标正常加载，外部曲绘使用原占位状态。

| 页面 | 桌面 | 手机 |
|---|---|---|
| 首页 | [1440px](screenshots/portfolio-home-desktop.png) | [390px](screenshots/portfolio-home-mobile.png) |
| 默认组合推荐 | [1440px](screenshots/portfolio-tools-desktop.png) | [390px](screenshots/portfolio-tools-mobile.png) |
| PB 展开详情 | [1440px](screenshots/portfolio-detail-pb-desktop.png) | [390px](screenshots/portfolio-detail-pb-mobile.png) |

- [FLAG 详情](screenshots/portfolio-detail-flag-desktop.png)
- [专项详情](screenshots/portfolio-detail-specialist-desktop.png)
- [皇冠详情](screenshots/portfolio-detail-crown-desktop.png)
- [手机深色](screenshots/portfolio-tools-mobile-dark.png)
- [Publication 同步等待](screenshots/portfolio-publication-waiting.png)

展开一首后，推荐理由仍默认收起。桌面详情截图演示再次展开理由，手机 PB 图保留理由收起状态。
