/* global hexo */
'use strict';

hexo.extend.filter.register('theme_inject', injects => {
  injects.head.raw('page-scoped-assets-head', `
<%
var __assetPath = String(page.path || '').replace(/^\\/+/, '');
var __isToplist = /^toplist(\\/|$)/.test(__assetPath);
var __isRecipes = /^recipes(\\/|$)/.test(__assetPath);
var __isProfile = /^(links|about)(\\/|$)/.test(__assetPath);
%>
<% if (__isToplist) { %>
<link rel="stylesheet" href="<%- url_for('/css/toplist.css') %>" data-page-asset="toplist">
<link rel="manifest" href="<%- url_for('/toplist/manifest.webmanifest') %>" data-page-asset="toplist">
<meta name="theme-color" content="#2f4154">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="微博热搜">
<link rel="apple-touch-icon" href="<%- url_for('/img/toplist-icon-192.png') %>">
<% } %>
<% if (__isRecipes) { %>
<link rel="stylesheet" href="<%- url_for('/css/recipes-page.css') %>" data-page-asset="recipes">
<% } %>
<% if (__isProfile) { %>
<link rel="stylesheet" href="<%- url_for('/css/profile-pages.css') %>" data-page-asset="profile">
<% } %>
`);

  injects.bodyEnd.raw('page-scoped-assets-scripts', `
<%
var __scriptPath = String(page.path || '').replace(/^\\/+/, '');
var __isRecipesScript = /^recipes(\\/|$)/.test(__scriptPath);
%>
<% if (__isRecipesScript) { %>
<script src="<%- url_for('/js/recipes-page.js') %>" defer data-page-asset="recipes"></script>
<% } %>
`);
});
