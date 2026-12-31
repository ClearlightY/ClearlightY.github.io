---
title: VPN on linux
description: "记录 Linux、Windows、macOS 下 Qv2ray 和 v2ray 核心文件的下载、路径配置和基础代理工具使用方法。"
categories: "资源分享"
tags:
  - "V2Ray"
  - "Qv2ray"
  - "Linux"
  - "代理工具"
abbrlink: 7479
date: 2020-03-04 22:24:37
---
1. vpn软件下载地址: <https://github.com/Qv2ray/Qv2ray/releases>
2. ray的核心文件:<https://github.com/v2ray/v2ray-core/releases>
3. 使用方法:
根据对应系统下载程序包

	双击打开 Qv2ray 程序

	程序运行后，会在当前目录 (Windows)，家目录下 .qv2ray (Linux) 或包内 Contents/Resources (MacOS) 生成程序配置文件和一个 generated 文件夹
点击首选项 或 Preference，设置 v2ray core 路径 和 v2ray 资源文件夹路径 （部分Linux发行版分别使用 /bin/v2ray 和 /etc/v2ray，Windows 和 MacOS 需要从官方 releases 下载并解压缩，此种情况 core 路径和资源文件夹路径指向同一位置 ）(这里设置路径的问题, 下载好ray后, 将路径以及资源目录都指向ray的下载位置即可)

	点击OK保存配置，并开始添加连接

	使用鼠标中键点击托盘图标或使用按钮即可启动 v2ray
	![在这里插入图片描述](https://img-blog.csdnimg.cn/20200227144838584.png)

---
**[蓝奏云文件下载]**
1. [Qv2ray](https://www.lanzoui.com/i9q94sb)
2. [v2ray核心](https://www.lanzoui.com/i9q93jg)

windows版vpn, 下载直接打开exe即可
[V2rayN](https://www.lanzoui.com/i9q97lc)

<!-- {# Modify xyli 20261231 区分站内订阅说明和原推广入口
订阅地址: [地址](https://efanccyun.net/aff.php?aff=6200)
#} -->
装好 v2rayN 后，如果节点列表还是空的，可以参考[如何在 v2rayN 中添加饿饭云订阅](/posts/40064.html)。

<!-- {# Modify xyli 20261231 统一饿饭云推广链接
<a href="https://efanccyun.net/aff.php?aff=6200" target="_blank" rel="sponsored noopener">饿饭云旧推广入口</a>用于打开服务网站，个人订阅地址需要登录后从账户里复制。
Modify xyli 20261231 简化饿饭云链接文字
登录<a href="https://api.efanapi.com/aff.php?aff=6200" target="_blank" rel="sponsored noopener">饿饭云（推广链接）</a>后，可以从账户里复制个人订阅地址。
#} -->
登录<a href="https://api.efanapi.com/aff.php?aff=6200" target="_blank" rel="sponsored noopener">饿饭云</a>后，可以从账户里复制个人订阅地址。
