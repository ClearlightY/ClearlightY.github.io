/* global hexo */
'use strict';

hexo.extend.filter.register('theme_inject', injects => {
  injects.head.raw('page-scoped-assets-head', `
<%
var __assetPath = String(page.path || '').replace(/^\\/+/, '');
var __isToplist = /^toplist(\\/|$)/.test(__assetPath);
var __isRecipes = /^recipes(\\/|$)/.test(__assetPath);
%>
<% if (__isToplist) { %>
<link rel="stylesheet" href="<%- url_for('/css/toplist.css') %>" data-page-asset="toplist">
<% } %>
<% if (__isRecipes) { %>
<link rel="stylesheet" href="<%- url_for('/css/recipes-page.css') %>" data-page-asset="recipes">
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
