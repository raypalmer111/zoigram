/* DOM-only private library and profile forms. Lua owns all actions and permissions. */
(function () {
  'use strict';
  var routes = { setup: true, edit: true, editPost: true, saved: true, collections: true, chooseCollection: true, collection: true };
  var submitActions = { saveProfile: true, saveCaption: true, createCollection: true, renameCollection: true, connect: true };
  function text(state, key, fallback) { return state.labels && state.labels[key] || fallback || ''; }
  function append(parent, node) { parent.appendChild(node); return node; }
  function count(value) { value = Number(value); return isFinite(value) ? Math.max(0, Math.floor(value)) : 0; }
  function permitted(state, action) {
    var groups = [state.actions, state.settings && state.settings.actions, state.profileEdit && state.profileEdit.actions, state.editPost && state.editPost.actions, state.collection && state.collection.actions, state.collectionTarget && state.collectionTarget.actions];
    for (var i = 0; i < groups.length; i++) if (groups[i] && groups[i][action] === true) return true;
    return action === 'back';
  }
  function ownPost(state) { var p = state.editPost; return !!(p && state.me && p.author && p.author.id === state.me.id); }
  function can(state, action) { return permitted(state, action) && (action !== 'saveCaption' || ownPost(state)); }
  function lock(node, disabled) { node.disabled = !!disabled; node.setAttribute('data-route-disabled', disabled ? 'true' : 'false'); return node; }
  function length(value) { return (String(value).match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || []).length; }
  function invalidForm(api, action) {
    var fields = api.content.querySelectorAll('[data-library-field-action]'), found = false;
    for (var i = 0; i < fields.length; i++) {
      var input = fields[i]; if (input.getAttribute('data-library-field-action') !== action) continue;
      found = true; var name = input.getAttribute('data-form-field'), limit = Number(input.getAttribute('data-form-limit')), value = String(input.value);
      if ((name === 'name' || name === 'collectionName' || name === 'server') && !/\S/.test(value)) return true;
      if (isFinite(limit) && limit > 0 && length(value) > limit) return true;
    }
    return !found;
  }
  function updateSubmits(api) {
    Array.prototype.forEach.call(api.content.querySelectorAll('[data-library-action]'), function (node) {
      var action = node.getAttribute('data-library-action');
      if (submitActions[action]) lock(node, node.getAttribute('data-library-base-disabled') === 'true' || invalidForm(api, action));
    });
  }
  function button(api, state, action, label, id, cls) {
    var node = api.button(action, label, null, id, undefined, cls || 'lib-secondary'); node.textContent = label;
    node.setAttribute('data-library-action', action); node.setAttribute('data-library-base-disabled', state.busy || !can(state, action) ? 'true' : 'false'); return lock(node, state.busy || !can(state, action));
  }
  function addButton(parent, api, state, action, label, id, cls) { if (can(state, action)) return append(parent, button(api, state, action, label, id, cls)); }
  function note(parent, api, value, cls) { if (value) append(parent, api.el('p', cls || 'lib-note', value)); }
  function row(parent, api, state, action, label, symbol, id, danger) {
    if (!can(state, action)) return;
    var node = button(api, state, action, label, id, 'lib-row' + (danger ? ' lib-danger' : '')); node.textContent = '';
    var mark = append(node, api.el('span', 'lib-row-mark')); append(mark, api.icon(symbol || 'bookmark'));
    append(node, api.el('span', 'lib-row-label', label)); append(node, api.el('span', 'lib-chevron', '›')); append(parent, node);
  }
  function group(parent, api, state, title) { var box = append(parent, api.el('section', 'lib-group')); append(box, api.el('h2', 'lib-heading', title)); return append(box, api.el('div', 'lib-card')); }
  function empty(api, state, title, description) {
    var box = append(api.content, api.el('div', 'lib-empty')); append(box, api.icon('bookmark')); append(box, api.el('strong', '', title)); note(box, api, description);
  }
  function updateCount(input) {
    var limit = Number(input.getAttribute('data-form-limit')), counters = input.parentNode && input.parentNode.querySelectorAll('.lib-field-count');
    if (!isFinite(limit) || limit <= 0 || !counters || !counters.length) return;
    var size = length(input.value);
    counters[0].textContent = size + ' / ' + limit; counters[0].className = 'lib-field-count' + (size > limit ? ' lib-danger' : '');
  }
  function field(parent, api, state, name, label, multiline, saveAction) {
    var form = state.form; if (!form || typeof form.id !== 'string' || !form.values || typeof form.values[name] !== 'string') return;
    var box = append(parent, api.el('label', 'lib-field')); append(box, api.el('span', 'lib-field-name', label));
    var input = append(box, api.el(multiline ? 'textarea' : 'input', 'lib-input'));
    if (!multiline) input.type = 'text'; else input.rows = name === 'bio' ? 4 : 5;
    input.value = form.values[name]; input.setAttribute('data-form-field', name); input.setAttribute('data-form-id', form.id); input.setAttribute('data-library-field-action', saveAction); input.setAttribute('aria-label', label); input.setAttribute('autocomplete', 'off');
    lock(input, state.busy || !can(state, saveAction));
    var limit = form.limits && Number(form.limits[name]);
    if (isFinite(limit) && limit > 0) {
      input.setAttribute('data-form-limit', limit);
      append(box, api.el('span', 'lib-field-count'));
      updateCount(input);
    }
    input.addEventListener('input', function () { updateCount(input); updateSubmits(api); });
    return input;
  }
  function settings(state, api) {
    var s = state.settings || {}, pad = append(api.content, api.el('div', 'lib-pad'));
    var identity = append(pad, api.el('div', 'lib-settings-identity')); var mark = append(identity, api.el('span', 'lib-account-mark')); append(mark, api.icon('user'));
    var copy = append(identity, api.el('div')); append(copy, api.el('strong', '', 'Zoigram')); if (s.username) append(copy, api.el('span', 'lib-muted', '@' + s.username));
    if (can(state, 'saved') || can(state, 'following')) {
      var library = group(pad, api, state, text(state, 'library', 'Your library'));
      row(library, api, state, 'saved', text(state, 'savedPosts', 'Saved posts'), 'bookmark');
      row(library, api, state, 'following', text(state, 'following', 'Following'), 'user');
    }
    if (can(state, 'blocks')) {
      var privacy = group(pad, api, state, text(state, 'privacy', 'Privacy'));
      if (can(state, 'setPresence') && typeof s.presenceVisible === 'boolean') {
        var label = api.presenceWords(state)[2], toggle = api.button('setPresence', label, null, undefined, s.presenceVisible ? 'hide' : 'show', 'lib-row presence-setting');
        toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', String(s.presenceVisible));
        append(toggle, api.el('span', 'lib-row-label', label)); append(toggle, api.el('span', 'presence-switch'));
        lock(toggle, state.busy); append(privacy, toggle);
      }
      row(privacy, api, state, 'blocks', text(state, 'blocks', 'Blocked accounts'), 'user');
    }
    var language = group(pad, api, state, text(state, 'language', 'Language'));
    var languageRow = append(language, api.el('div', 'lib-language'));
    append(languageRow, api.el('span', 'lib-language-mark', 'Aa'));
    var languageCopy = append(languageRow, api.el('div')); append(languageCopy, api.el('strong', '', typeof s.automaticLanguage === 'string' ? s.automaticLanguage : text(state, 'automaticLanguage', 'Same as the game')));
    if (s.languageName) append(languageCopy, api.el('span', 'lib-muted', s.languageName));
    note(pad, api, text(state, 'languageHelp', 'The language changes automatically with the game.'));
    if (can(state, 'connect') && state.form && typeof state.form.values.server === 'string') {
      field(pad, api, state, 'server', text(state, 'serverAddress', 'Zoigram server address'), false, 'connect');
      addButton(pad, api, state, 'connect', text(state, 'connect', 'Connect'), undefined, 'lib-secondary');
    }
    if (s.localCommunity) note(pad, api, text(state, 'localCommunity', 'Local community on this computer.'));
    addButton(pad, api, state, 'logout', text(state, 'logout', 'Log out'), undefined, 'lib-logout lib-danger');
  }
  function editProfile(state, api) {
    var e = state.profileEdit, p = e && e.profile;
    if (!e || !p) { empty(api, state, text(state, 'loading', 'Loading…')); return; }
    var pad = append(api.content, api.el('div', 'lib-pad'));
    var avatarBox = append(pad, api.el('div', 'lib-avatar-editor')), picture = api.avatar(p); picture.className += ' lib-avatar'; append(avatarBox, picture);
    addButton(avatarBox, api, state, 'uploadAvatar', text(state, 'uploadAvatar', 'Upload photo'), p.id, 'lib-text-button');
    addButton(avatarBox, api, state, 'removeAvatar', text(state, 'removeAvatar', 'Remove avatar'), p.id, 'lib-text-button lib-muted');
    if (e.avatarPending) {
      note(pad, api, text(state, 'avatarWaiting', 'Choose a photo in your browser. Your avatar will update here.'));
      note(pad, api, text(state, 'browserFallback', 'Browser did not open? Copy the link and paste it into your browser address bar.'));
      addButton(pad, api, state, 'copyAvatarLink', text(state, 'copyBrowserLink', 'Copy browser link'), p.id, 'lib-secondary');
    }
    var handle = append(pad, api.el('div', 'lib-handle-box')); append(handle, api.el('span', 'lib-field-name', text(state, 'accountId', 'Account ID'))); append(handle, api.el('strong', '', '@' + (p.username || '')));
    note(handle, api, text(state, 'accountIdHelp', 'Your ID follows your name, using lowercase letters and underscores.'));
    field(pad, api, state, 'name', text(state, 'name', 'Name'), false, 'saveProfile'); field(pad, api, state, 'bio', text(state, 'bio', 'Bio'), true, 'saveProfile');
    addButton(pad, api, state, 'saveProfile', text(state, 'save', 'Save changes'), p.id, 'lib-primary');
    var account = group(pad, api, state, text(state, 'account', 'Account'));
    row(account, api, state, 'accountAccess', text(state, 'accountAccess', 'Sign-in and recovery'), 'user', p.id);
    if (!e.accountConfigured) note(pad, api, text(state, 'accountSetupHint', 'Set up your login and password before logging out.'), 'lib-note lib-warning');
    if (e.accountPending) {
      note(pad, api, text(state, 'browserFallback', 'Browser did not open? Copy the link and paste it into your browser address bar.'));
      addButton(pad, api, state, 'copyAccountLink', text(state, 'copyBrowserLink', 'Copy browser link'), p.id, 'lib-secondary');
    }
  }
  function editPost(state, api) {
    var p = state.editPost;
    if (!p || !ownPost(state)) { empty(api, state, text(state, 'editCaption', 'Edit caption'), text(state, 'unavailable', 'This post is unavailable.')); return; }
    var pad = append(api.content, api.el('div', 'lib-pad'));
    var preview = append(pad, api.el('div', 'lib-edit-preview')); preview.setAttribute('role', 'img'); preview.setAttribute('aria-label', text(state, 'publication', 'Post'));
    api.loadMedia(preview, p.imageUrl, p.mediaKey, '');
    field(pad, api, state, 'editCaption', text(state, 'caption', 'Caption'), true, 'saveCaption');
    note(pad, api, text(state, 'captionEditHint', 'Your photo, likes and comments stay unchanged.'));
    addButton(pad, api, state, 'saveCaption', text(state, 'save', 'Save changes'), p.id, 'lib-primary'); addButton(pad, api, state, 'back', text(state, 'cancel', 'Cancel'), undefined, 'lib-text-button lib-centered');
  }
  function posts(state, api) {
    if (state.route === 'saved' && can(state, 'collections')) {
      var library = append(api.content, api.el('div', 'lib-pad lib-saved-heading'));
      row(library, api, state, 'collections', text(state, 'savedCollections', 'Saved collections'), 'bookmark');
    }
    (state.posts || []).forEach(function (post) { api.renderPost(post, state); });
    if (!(state.posts || []).length) empty(api, state, text(state, 'emptySaved', 'A place for your favorites'), text(state, 'emptySavedHint', 'Save a post to find it here.'));
    var action = state.route === 'collection' ? 'moreCollection' : 'more';
    if (state.hasMore) addButton(api.content, api, state, action, text(state, 'more', 'Show more'), state.collection && state.collection.id, 'lib-more');
  }
  function collections(state, api) {
    var pad = append(api.content, api.el('div', 'lib-pad')), choosing = state.route === 'chooseCollection', target = state.collectionTarget;
    note(pad, api, text(state, 'privateCollections', 'Only you can see these collections.'), 'lib-private');
    if (choosing && target) addButton(pad, api, state, 'savePost', text(state, target.saved ? 'unsavePost' : 'savePost', target.saved ? 'Remove from saved' : 'Save post'), target.id, 'lib-secondary');
    var list = append(pad, api.el('div', 'lib-collections'));
    (state.collections || []).forEach(function (collection) {
      var action = choosing ? 'addToCollection' : 'collection'; if (!can(state, action)) return;
      var item = button(api, state, action, collection.name, collection.id, 'lib-collection-card'); item.textContent = '';
      var emblem = append(item, api.el('span', 'lib-collection-emblem')); append(emblem, api.icon('bookmark'));
      var copy = append(item, api.el('div', 'lib-collection-copy')); append(copy, api.el('strong', '', collection.name)); append(copy, api.el('small', '', count(collection.postCount) + ' ' + text(state, 'posts', 'posts')));
      append(item, api.el('span', 'lib-chevron', '›')); append(list, item);
    });
    if (!(state.collections || []).length) { note(list, api, text(state, 'emptyCollections', 'Your collections start here.'), 'lib-collections-empty'); }
    if (can(state, 'createCollection')) {
      var create = append(pad, api.el('section', 'lib-new-collection')); var plus = append(create, api.el('span', 'lib-new-mark')); append(plus, api.icon('plus'));
      append(create, api.el('h2', 'lib-heading', text(state, 'createCollection', 'New collection')));
      field(create, api, state, 'collectionName', text(state, 'collectionName', 'Collection name'), false, 'createCollection');
      addButton(create, api, state, 'createCollection', text(state, 'createCollection', 'Create collection'), undefined, 'lib-primary');
    }
  }
  function collection(state, api) {
    var c = state.collection; if (!c) { empty(api, state, text(state, 'loading', 'Loading…')); return; }
    var pad = append(api.content, api.el('div', 'lib-pad lib-collection-settings'));
    note(pad, api, text(state, 'privateCollections', 'Only you can see this collection.'), 'lib-private');
    field(pad, api, state, 'collectionName', text(state, 'collectionName', 'Collection name'), false, 'renameCollection');
    addButton(pad, api, state, 'renameCollection', text(state, 'renameCollection', 'Save name'), c.id, 'lib-secondary');
    if (c.confirmDelete) note(pad, api, text(state, 'collectionDeleteHint', 'Delete this collection? The original posts will remain.'), 'lib-note lib-warning');
    addButton(pad, api, state, 'deleteCollection', text(state, c.confirmDelete ? 'confirmDeleteCollection' : 'deleteCollection', c.confirmDelete ? 'Confirm deletion' : 'Delete collection'), c.id, 'lib-text-button lib-centered lib-danger');
    posts(state, api);
  }
  function render(state, api) {
    if (!state || !routes[state.route]) return false;
    api.content.className = 'phone-route library-route library-' + state.route; api.content.setAttribute('data-phone-route', state.route);
    ({setup: settings, edit: editProfile, editPost: editPost, saved: posts, collections: collections, chooseCollection: collections, collection: collection})[state.route](state, api);
    update(state, api);
    var titles = {setup: ['settings', 'Settings'], edit: ['editProfile', 'Edit profile'], editPost: ['editCaption', 'Edit caption'], saved: ['savedPosts', 'Saved posts'], collections: ['savedCollections', 'Saved collections'], chooseCollection: ['addToCollection', 'Save to collection'], collection: ['savedCollections', 'Collection']};
    return {title: state.route === 'collection' && state.collection ? state.collection.name : text(state, titles[state.route][0], titles[state.route][1]), hideNav: true, hideHeaderActions: true};
  }
  function update(state, api) {
    if (!state || !routes[state.route] || api.content.getAttribute('data-phone-route') !== state.route) return false;
    Array.prototype.forEach.call(api.content.querySelectorAll('[data-library-action]'), function (node) { var disabled = state.busy || !can(state, node.getAttribute('data-library-action')); node.setAttribute('data-library-base-disabled', disabled ? 'true' : 'false'); lock(node, disabled); });
    Array.prototype.forEach.call(api.content.querySelectorAll('[data-library-field-action]'), function (node) { lock(node, state.busy || !can(state, node.getAttribute('data-library-field-action'))); updateCount(node); });
    updateSubmits(api);
    return true;
  }
  window.ZoigramLibraryRoutes = {supported: function (route) { return routes[route] === true; }, render: render, update: update};
})();
