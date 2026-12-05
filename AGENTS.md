# tmmd
## TMMD 版本一致性硬规

- 版本号唯一正本为 `package.json` 与 `src-tauri/tauri.conf.json`;`docs/CHANGELOG.md`、`README.md` 及多语 README(en/zh/ja)、`HANDOFF.md` 须与之保持一致,发版时一并刷新并替换对应版本实机截图,旧版本截图移入归档目录,不在仓内堆叠。
- 官网仓 `F:\projects\ouuut-tmmd-lab`(https://tmmd.ouuut.com/) 的三语页面须与软件版本同步:版本号、下载包体积与 SHA-256、核心卖点、实机截图同批次更新,部署前走离屏桌面+手机截图验收绿灯,再推 Cloudflare Pages 生产环境。
- 软件仓改动收口需推齐 GitHub 与自托管 Gitea 双远端,不遗漏任一端。
