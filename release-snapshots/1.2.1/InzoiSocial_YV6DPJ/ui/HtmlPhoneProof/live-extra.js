/* Remaining phone pages. Only public DTOs enter the DOM; Lua owns every action. */
(function () {
  'use strict';
  var routes = { following: true, blocks: true, locationFeed: true, deletePost: true, login: true, announcement: true, photoEdit: true, stories: true };
  function text(state, key, fallback) { return state.labels && state.labels[key] || fallback || ''; }
  function append(parent, child) { parent.appendChild(child); return child; }
  function lock(node, disabled) { node.disabled = !!disabled; node.setAttribute('data-route-disabled', disabled ? 'true' : 'false'); return node; }
  function permitted(state, name, owner) { return name === 'back' || !!(owner && owner.actions && owner.actions[name] === true || state.actions && state.actions[name] === true); }
  function control(api, state, name, label, symbol, id, owner, cls, explicit) {
    var node = api.button(name, label, symbol, id, undefined, cls || 'extra-secondary');
    node.setAttribute('data-extra-action', name); node.setAttribute('data-extra-permitted', explicit === true || permitted(state, name, owner) ? 'true' : 'false');
    return lock(node, state.busy || node.getAttribute('data-extra-permitted') !== 'true');
  }
  function named(api, state, name, label, id, owner, cls) { var node = control(api, state, name, label, null, id, owner, cls); node.textContent = label; return node; }
  function addAction(parent, api, state, name, label, id, owner, cls) { if (permitted(state, name, owner)) return append(parent, named(api, state, name, label, id, owner, cls)); }
  function title(parent, api, symbol, heading, hint) {
    var hero = append(parent, api.el('div', 'extra-hero')), emblem = append(hero, api.el('span', 'extra-emblem')); append(emblem, api.icon(symbol));
    append(hero, api.el('h2', '', heading)); if (hint) append(hero, api.el('p', '', hint)); return hero;
  }
  function empty(parent, api, state, symbol, heading, hint) {
    var box = append(parent, api.el('div', 'extra-empty')); append(box, api.icon(symbol)); append(box, api.el('strong', '', heading));
    if (hint) append(box, api.el('p', '', hint));
  }
  function isOwn(state, post) { return !!(post && state.me && post.author && post.author.id === state.me.id); }
  function photo(parent, api, state, post, maxHeight) {
    if (!post || !post.imageUrl) return;
    var image = append(parent, api.el('div', 'extra-photo')); image.setAttribute('role', 'img'); image.setAttribute('aria-label', post.caption || text(state, 'photos', 'Photo'));
    var width = Math.max(1, Number(post.width) || 1), height = Math.max(1, Number(post.height) || 1), viewport = Math.max(240, (state.rect && Number(state.rect.width) || 336) - 32);
    image.style.height = Math.max(100, Math.min(maxHeight, viewport * height / width)) + 'px'; api.loadMedia(image, post.imageUrl, post.mediaKey, ''); return image;
  }
  function accounts(state, api) {
    var list = state.accounts || [], blocked = state.route === 'blocks', box = append(api.content, api.el('div', 'extra-accounts'));
    if (!list.length) empty(box, api, state, 'user', text(state, 'accountsEmpty', 'No one here yet.'));
    list.forEach(function (person) {
      var row = append(box, api.el('div', 'extra-account-row'));
      var open = control(api, state, 'profile', person.displayName, null, person.id, person, 'extra-account-profile'); append(open, api.avatar(person));
      var copy = append(open, api.el('span', 'extra-account-copy')), name = append(copy, api.el('span', 'extra-account-name')); api.authorName(name, person);
      append(copy, api.el('span', 'extra-handle', '@' + person.username)); append(row, open);
      if (blocked && permitted(state, 'unblock', person)) append(row, named(api, state, 'unblock', text(state, 'unblock', 'Unblock'), person.id, person, 'extra-unblock'));
      else { var arrow = append(open, api.icon('chevronRight')); arrow.className += ' extra-account-arrow'; }
    });
    if (!blocked && state.hasMore) addAction(box, api, state, 'moreAccounts', text(state, 'more', 'Show more'), undefined, null, 'extra-more');
  }
  function locationFeed(state, api) {
    var location = state.location || {}, heading = append(api.content, api.el('div', 'extra-location-heading'));
    var mark = append(heading, api.el('span', 'extra-location-mark')); append(mark, api.icon('pin'));
    var copy = append(heading, api.el('div', 'extra-location-copy')); append(copy, api.el('h2', '', location.name || text(state, 'chooseLocation', 'Location')));
    append(copy, api.el('p', '', text(state, 'locationPrivacy', 'This is an in-game location, not your real address.')));
    var posts = state.posts || []; posts.forEach(function (post) { api.renderPost(post, state, api.content); });
    if (!posts.length) empty(api.content, api, state, 'pin', text(state, 'emptyFeed', 'No photos yet.'));
    if (state.hasMore) addAction(api.content, api, state, 'moreLocation', text(state, 'more', 'Show more'), undefined, null, 'extra-more');
  }
  function deletePost(state, api) {
    var post = state.deletePost, box = append(api.content, api.el('div', 'extra-pad extra-delete'));
    if (!isOwn(state, post)) { empty(box, api, state, 'trash', text(state, 'unavailable', 'This post is unavailable.')); addAction(box, api, state, 'back', text(state, 'back', 'Back'), undefined, null, 'extra-secondary'); return; }
    title(box, api, 'trash', text(state, 'deletePostTitle', 'Delete this post?'), text(state, 'deletePostHelp', 'The photo, likes and comments will be removed. This cannot be undone.'));
    photo(box, api, state, post, 206); if (post.caption) append(box, api.el('p', 'extra-delete-caption', post.caption));
    addAction(box, api, state, 'confirmDelete', text(state, 'confirmDeletePost', 'Delete post'), post.id, null, 'extra-primary extra-destructive');
    addAction(box, api, state, 'back', text(state, 'keepPost', 'Keep post'), undefined, null, 'extra-secondary');
  }
  function login(state, api) {
    var login = state.login || {}, box = append(api.content, api.el('div', 'extra-pad extra-login'));
    append(box, api.el('div', 'extra-wordmark', 'Zoigram'));
    title(box, api, 'heart', text(state, 'loginTitle', 'Life. Through your lens.'), text(state, 'loginSubtitle', 'Photos, people and moments from inZOI.'));
    if (login.pending) {
      var waiting = append(box, api.el('div', 'extra-handoff')); append(waiting, api.icon('user')); append(waiting, api.el('p', '', text(state, 'loginHelp', 'Sign in to Zoigram in your browser, then return to the game.')));
      addAction(box, api, state, 'openLogin', text(state, 'openLogin', 'Open sign-in page'), undefined, login, 'extra-primary');
      addAction(box, api, state, 'copyLoginLink', text(state, 'copyBrowserLink', 'Copy browser link'), undefined, login, 'extra-secondary');
      // Allow only the validated, short-lived user-code link. No device/session token.
      if (typeof login.browserUrl === 'string' && /^(?:https:\/\/[a-zA-Z0-9][a-zA-Z0-9.-]*(?::[0-9]+)?|http:\/\/127\.0\.0\.1:[0-9]+)\/connect\?code=[A-F0-9]{10}&lang=en$/.test(login.browserUrl)) {
        var fallback = append(box, api.el('div', 'extra-login-fallback'));
        append(fallback, api.el('p', '', text(state, 'loginManual', 'Copy the link below and open it in your browser.')));
        var linkLabel = text(state, 'loginLink', 'Browser link · Ctrl+A, Ctrl+C');
        append(fallback, api.el('label', 'extra-login-link-label', linkLabel));
        var link = append(fallback, api.el('textarea', 'extra-login-link'));
        link.value = login.browserUrl; link.readOnly = true; link.setAttribute('readonly', ''); link.setAttribute('rows', '3'); link.setAttribute('aria-label', linkLabel); link.setAttribute('spellcheck', 'false');
        link.onfocus = function () { if (typeof this.select === 'function') this.select(); };
      }
      addAction(box, api, state, 'cancelLogin', text(state, 'cancelLogin', 'Start again'), undefined, login, 'extra-text-button extra-centered');
    } else addAction(box, api, state, 'login', text(state, 'loginAction', 'Sign in / Create account'), undefined, login, 'extra-primary');
    append(box, api.el('p', 'extra-login-privacy', text(state, 'loginPrivacy', 'Zoigram username and password. No email or Steam.')));
    addAction(box, api, state, 'settings', text(state, 'settings', 'Settings'), undefined, login, 'extra-text-button extra-centered extra-muted');
  }
  function announcement(state, api) {
    var item = state.announcement, box = append(api.content, api.el('article', 'extra-pad extra-announcement'));
    if (!item) { empty(box, api, state, 'mail', text(state, 'unavailable', 'This announcement is unavailable.')); return; }
    var emblem = append(box, api.el('span', 'extra-emblem')); append(emblem, api.icon('mail'));
    append(box, api.el('span', 'extra-kicker', 'Zoigram')); append(box, api.el('h2', '', item.title)); append(box, api.el('p', 'extra-announcement-body', item.body));
    addAction(box, api, state, 'back', text(state, 'back', 'Back'), undefined, null, 'extra-secondary');
  }
  function photoEdit(state, api) {
    var edit = state.photoEdit || {}, post = edit.post, box = append(api.content, api.el('div', 'extra-pad extra-photo-edit'));
    if (!edit.available || !isOwn(state, post)) { empty(box, api, state, 'user', text(state, 'photoEditUnavailable', 'Photo replacement is unavailable.')); addAction(box, api, state, 'back', text(state, 'back', 'Back'), undefined, null, 'extra-secondary'); return; }
    title(box, api, 'plus', text(state, 'photoEditTitle', 'Replace photo'), text(state, 'photoEditHelp', 'Choose a new photo in your browser. Your likes, comments and caption will stay.'));
    photo(box, api, state, post, 220);
    if (edit.photoCounter) append(box, api.el('p', 'extra-photo-counter', edit.photoCounter));
    if (edit.pending) {
      var pending = append(box, api.el('div', 'extra-handoff')); append(pending, api.icon('plus')); append(pending, api.el('p', '', text(state, 'photoEditWaiting', 'Choose your photo in the browser and return here.')));
      var remaining = append(pending, api.el('span', 'extra-remaining', edit.remainingText || '')); remaining.setAttribute('data-extra-role', 'remaining');
    }
    addAction(box, api, state, 'openPhotoEdit', text(state, 'openPhotoEdit', 'Open photo replacement'), post.id, edit, 'extra-primary');
    if (edit.pending && permitted(state, 'copyPhotoEditLink', edit)) {
      append(box, api.el('p', 'extra-muted', text(state, 'browserFallback', 'Browser did not open? Copy the link and paste it into your browser address bar.')));
      addAction(box, api, state, 'copyPhotoEditLink', text(state, 'copyBrowserLink', 'Copy browser link'), post.id, edit, 'extra-secondary');
    }
    addAction(box, api, state, 'retryPhotoEdit', text(state, 'retryPhotoEdit', 'Create a new link'), post.id, edit, 'extra-primary');
    addAction(box, api, state, 'back', text(state, 'back', 'Back'), undefined, null, 'extra-secondary');
  }
  function stories(state, api) {
    var list = state.stories || [], box = append(api.content, api.el('div', 'extra-stories'));
    if (permitted(state, 'storyCreate')) {
      var add = control(api, state, 'storyCreate', text(state, 'addStory', 'Add story'), 'plus', undefined, null, 'extra-story-create');
      append(add, api.el('span', '', text(state, 'addStory', 'Add story'))); append(box, add);
    }
    if (!list.length) empty(box, api, state, 'plus', text(state, 'noStories', 'No stories yet'), text(state, 'noStoriesHint', 'Share a photo for 24 hours.'));
    list.forEach(function (story) {
      var row = control(api, state, 'story', story.author.displayName, null, story.id, null, 'extra-story-row', true);
      var ring = append(row, api.el('span', 'story-ring' + (story.author.creator ? ' creator-ring' : ''))); append(ring, api.avatar(story.author));
      var copy = append(row, api.el('span', 'extra-story-copy')), name = append(copy, api.el('span', 'extra-account-name')); api.authorName(name, story.author);
      append(copy, api.el('span', 'extra-handle', api.age(story.createdAt, state)));
      if (story.caption) append(copy, api.el('span', 'extra-story-caption', story.caption));
      var arrow = append(row, api.icon('chevronRight')); arrow.className += ' extra-story-arrow'; append(box, row);
    });
    if (state.hasMore) addAction(box, api, state, 'moreStories', text(state, 'more', 'Show more'), undefined, null, 'extra-more');
  }
  function update(state, api) {
    if (!state || !routes[state.route] || api.content.getAttribute('data-phone-route') !== state.route) return false;
    Array.prototype.forEach.call(api.content.querySelectorAll('[data-extra-action]'), function (node) {
      var action = node.getAttribute('data-extra-action'), allowed = node.getAttribute('data-extra-permitted') === 'true';
      if (state.route === 'photoEdit' && (action === 'openPhotoEdit' || action === 'retryPhotoEdit' || action === 'copyPhotoEditLink')) {
        var edit = state.photoEdit;
        allowed = allowed && !!(edit && edit.available && isOwn(state, edit.post) && edit.actions && edit.actions[action] === true);
      }
      lock(node, state.busy || !allowed);
    });
    if (state.route === 'photoEdit' && state.photoEdit) {
      var remaining = api.content.querySelectorAll('[data-extra-role="remaining"]')[0]; if (remaining) remaining.textContent = state.photoEdit.remainingText || '';
    }
    return true;
  }
  function render(state, api) {
    if (!state || !routes[state.route]) return false;
    api.content.className = 'phone-route extra-route extra-' + state.route; api.content.setAttribute('data-phone-route', state.route);
    ({ following: accounts, blocks: accounts, locationFeed: locationFeed, deletePost: deletePost, login: login, announcement: announcement, photoEdit: photoEdit, stories: stories })[state.route](state, api);
    var names = { following: ['following', 'Following'], blocks: ['blocks', 'Blocked accounts'], locationFeed: ['chooseLocation', 'Location'], deletePost: ['confirmDeletePost', 'Delete post'], login: ['brand', 'Zoigram'], announcement: ['announcement', 'Announcement'], photoEdit: ['photoEditTitle', 'Replace photo'], stories: ['stories', 'Stories'] };
    return { title: text(state, names[state.route][0], names[state.route][1]), hideNav: true, hideHeaderActions: state.route === 'login' || state.route === 'deletePost' || state.route === 'photoEdit' || state.route === 'announcement', dark: false };
  }
  window.ZoigramExtraRoutes = { supported: function (route) { return routes[route] === true; }, render: render, update: update };
})();
