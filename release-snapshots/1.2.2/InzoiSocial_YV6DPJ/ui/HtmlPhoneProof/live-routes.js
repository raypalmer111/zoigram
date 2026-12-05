/* DOM-only phone pages. Lua owns permissions, drafts, playback and actions. */
(function () {
  'use strict';
  var routes = { profile: true, create: true, story: true, post: true, locations: true };
  function text(state, key, fallback) { return state.labels && state.labels[key] || fallback || ''; }
  function allowed(value, action) { return !!(value && value.actions && value.actions[action] === true); }
  function bound(value, max) { value = Number(value); return isFinite(value) ? Math.max(0, Math.min(max, value)) : 0; }
  function lock(node, disabled) { node.disabled = !!disabled; node.setAttribute('data-route-disabled', disabled ? 'true' : 'false'); return node; }
  function action(api, state, value, name, label, symbol, argument, cls) {
    return lock(api.button(name, label, symbol, value && value.id, argument, cls || 'route-secondary'), state.busy || !allowed(value, name));
  }
  function named(api, state, value, name, label, argument, cls) {
    var node = action(api, state, value, name, label, null, argument, cls); node.textContent = label; return node;
  }
  function append(parent, child) { parent.appendChild(child); return child; }
  function empty(api, state, title, hint) {
    var box = api.el('div', 'route-empty'); append(box, api.icon('bookmark'));
    append(box, api.el('strong', '', title)); if (hint) append(box, api.el('p', '', hint)); append(api.content, box);
  }
  function profile(state, api) {
    var p = state.profile;
    if (!p) { empty(api, state, text(state, 'loading', 'Loading…')); return; }
    var head = append(api.content, api.el('div', 'route-profile-head'));
    var summary = append(head, api.el('div', 'route-profile-summary'));
    var avatar = api.avatar(p); avatar.className += ' route-profile-avatar'; append(summary, avatar);
    [[p.postCount, 'posts', 'posts'], [p.followers, 'followers', 'followers'], [p.following, 'following', 'following']].forEach(function (stat) {
      var box = append(summary, api.el('div', 'route-stat')); append(box, api.el('strong', '', bound(stat[0], 1000000000)));
      append(box, api.el('span', '', text(state, stat[1], stat[2])));
    });
    var name = append(head, api.el('div', 'route-profile-name')); api.authorName(name, p);
    append(head, api.el('div', 'route-handle', '@' + p.username));
    var activity = api.presenceText(p, state);
    if (activity) append(head, api.el('div', 'presence-caption', activity));
    if (p.bio) append(head, api.el('p', 'route-bio', p.bio));
    var controls = append(head, api.el('div', 'route-profile-actions'));
    if (p.isSelf && allowed(p, 'edit')) append(controls, named(api, state, p, 'edit', text(state, 'editProfile', 'Edit profile')));
    if (!p.isSelf) {
      if (allowed(p, 'follow')) append(controls, named(api, state, p, 'follow', text(state, p.isFollowing ? 'followingState' : 'follow', p.isFollowing ? 'Following' : 'Follow'), undefined, p.isFollowing ? 'route-secondary' : 'route-primary'));
      if (allowed(p, 'message')) append(controls, named(api, state, p, 'message', text(state, 'message', 'Message')));
    }
    var power = p.creatorPower;
    if (p.isSelf && p.creator && power && power.visible) {
      var powerBox = append(head, api.el('div', 'route-power'));
      var powerButton = api.button('creatorPower', power.label || 'Creator', null, p.id, undefined, 'route-power-button');
      powerButton.setAttribute('data-role', 'creator-button'); lock(powerButton, state.busy || !power.enabled);
      var fill = append(powerButton, api.el('span', 'route-power-fill')); fill.setAttribute('data-role', 'creator-fill'); fill.style.width = bound(power.charge, 100) + '%';
      var title = append(powerButton, api.el('span', 'route-power-label', power.label)); title.setAttribute('data-role', 'creator-label'); append(powerBox, powerButton);
      if (power.description) append(powerBox, api.el('p', 'route-note', power.description));
      var status = append(powerBox, api.el('p', 'route-power-status', power.status || '')); status.setAttribute('data-role', 'creator-status');
    }
    if (p.isSelf && (allowed(p, 'saved') || allowed(p, 'collections'))) {
      var library = append(head, api.el('div', 'route-library'));
      [['collections', 'savedCollections', 'Saved collections', 'bookmark'], ['saved', 'savedPosts', 'Saved posts', 'bookmark']].forEach(function (entry) {
        if (!allowed(p, entry[0])) return;
        var item = action(api, state, p, entry[0], text(state, entry[1], entry[2]), entry[3], undefined, 'route-library-item');
        append(item, api.el('span', '', text(state, entry[1], entry[2]))); append(item, api.el('span', 'route-chevron', '›')); append(library, item);
      });
    }
    var gridHeading = append(api.content, api.el('div', 'route-grid-heading'));
    append(gridHeading, api.icon('grid')); append(gridHeading, api.el('span', '', text(state, 'photos', 'Photos')));
    var posts = state.posts || [], grid = append(api.content, api.el('div', 'route-profile-grid'));
    var size = Math.floor(((state.rect && state.rect.width || 336) - 4) / 3);
    posts.forEach(function (post) {
      var tile = api.button('post', post.caption || post.author.displayName, null, post.id, undefined, 'route-grid-photo');
      tile.style.width = size + 'px'; tile.style.height = size + 'px'; lock(tile, state.busy);
      var photo = append(tile, api.el('span', 'route-grid-image')); api.loadMedia(photo, post.imageUrl, post.mediaKey, '');
      if (post.photoCount > 1) append(tile, api.el('span', 'route-album-count', '1/' + post.photoCount));
      append(grid, tile);
    });
    if (!posts.length) empty(api, state, text(state, 'emptyPhotos', 'Your story in pictures'), text(state, 'emptyPhotosHint', 'Published photos will appear here.'));
    if (state.hasMore) { var more = api.captionButton('more', text(state, 'more', 'More'), undefined, 'route-more'); lock(more, state.busy); append(api.content, more); }
  }
  function create(state, api) {
    var d = state.draft;
    if (!d) { empty(api, state, text(state, 'loading', 'Loading…')); return; }
    var box = append(api.content, api.el('div', 'route-composer'));
    if (state.features && state.features.stories) {
      var kinds = append(box, api.el('div', 'route-kind-tabs'));
      [['post', 'publication', 'Post'], ['story', 'story', 'Story']].forEach(function (entry) {
        var control = named(api, state, d, 'publicationKind', text(state, entry[1], entry[2]), entry[0], d.kind === entry[0] || !d.kind && entry[0] === 'post' ? 'active' : '');
        append(kinds, control);
      });
    }
    var photos = d.photos || [], index = Math.max(1, Math.min(Number(d.index) || 1, photos.length)), selected = photos[index - 1];
    if (selected) {
      var preview = append(box, api.el('div', 'route-draft-preview')); preview.setAttribute('role', 'img'); preview.setAttribute('aria-label', text(state, 'photos', 'Photos'));
      if (!selected.imageUrl || !api.localPhoto || !api.localPhoto(preview, selected.imageUrl)) preview.textContent = text(state, 'missingPhoto', 'Photo unavailable. Retake it or remove it from the draft.');
      var meta = append(box, api.el('div', 'route-photo-meta')); append(meta, api.el('span', '', d.photoCounter || index + ' / ' + photos.length));
      if (index === 1 && d.kind !== 'story') append(meta, api.el('span', 'route-cover-label', text(state, 'cover', 'Cover')));
      var strip = append(box, api.el('div', 'route-draft-strip'));
      photos.forEach(function (photo, i) {
        var tile = action(api, state, d, 'draftPhoto', String(i + 1), null, photo.index || i + 1, 'route-draft-thumbnail' + (index === i + 1 ? ' selected' : ''));
        var image = append(tile, api.el('span', 'route-draft-thumbnail-image'));
        if (!photo.imageUrl || !api.localPhoto || !api.localPhoto(image, photo.imageUrl)) image.textContent = String(i + 1);
        tile.setAttribute('aria-pressed', index === i + 1 ? 'true' : 'false'); append(strip, tile);
      });
      var previewError = append(box, api.el('p', 'route-photo-error')); previewError.setAttribute('data-role', 'draft-preview-error'); previewError.setAttribute('role', 'alert'); previewError.style.display = 'none';
      var tools = append(box, api.el('div', 'route-draft-tools'));
      if (allowed(d, 'photoLeft')) append(tools, named(api, state, d, 'photoLeft', '‹', undefined, 'route-photo-arrow'));
      if (allowed(d, 'camera')) append(tools, named(api, state, d, 'camera', text(state, 'retake', 'Retake'), undefined, 'route-text-button'));
      if (allowed(d, 'removePhoto')) append(tools, named(api, state, d, 'removePhoto', text(state, 'removePhoto', 'Remove'), undefined, 'route-text-button route-danger'));
      if (allowed(d, 'photoRight')) append(tools, named(api, state, d, 'photoRight', '›', undefined, 'route-photo-arrow'));
      if (allowed(d, 'coverPhoto')) append(box, named(api, state, d, 'coverPhoto', text(state, 'makeCover', 'Make cover'), undefined, 'route-secondary'));
    } else {
      var captureLabel = text(state, 'openPhotoMode', 'Open Photo Mode');
      var placeholder = append(box, action(api, state, d, 'addPhoto', captureLabel, 'camera', undefined, 'route-capture-placeholder'));
      placeholder.style.height = Math.round(Math.min(330, (state.rect.width || 336) * 0.66)) + 'px';
      append(placeholder, api.el('strong', '', captureLabel));
    }
    if (photos.length && allowed(d, 'addPhoto')) append(box, named(api, state, d, 'addPhoto', text(state, 'addPhoto', 'Add photo'), undefined, 'route-secondary'));
    if (d.kind === 'story') append(box, api.el('p', 'route-note', text(state, 'storyHint', 'One photo. Your story disappears after 24 hours.')));
    var field = append(box, api.el('label', 'route-caption-field')); append(field, api.el('span', 'route-field-title', text(state, 'caption', 'Caption')));
    var input = append(field, api.el('textarea', 'route-caption')); input.value = d.caption || ''; input.setAttribute('data-input', 'caption'); input.setAttribute('data-draft-id', d.id); input.setAttribute('aria-label', text(state, 'caption', 'Caption')); input.rows = 4;
    lock(input, state.busy || d.pending || !allowed(d, 'draftCaption'));
    var footer = append(field, api.el('div', 'route-caption-footer')); append(footer, api.el('span', '', text(state, 'mentionHint', 'Mention a player with @ID.')));
    var count = append(footer, api.el('span', 'route-caption-count'));
    function countCaption() { var length = (String(input.value).match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || []).length; count.textContent = length + ' / ' + (d.captionLimit || 2200); count.className = 'route-caption-count' + (length > (d.captionLimit || 2200) ? ' route-danger' : ''); }
    input.addEventListener('input', countCaption); countCaption();
    if (d.kind !== 'story' && (allowed(d, 'chooseLocation') || d.location)) {
      var location = append(box, api.el('div', 'route-draft-location'));
      if (d.location) append(location, api.el('strong', '', d.location.name));
      if (allowed(d, 'chooseLocation')) append(location, named(api, state, d, 'chooseLocation', text(state, 'chooseLocation', 'Add location'), undefined, 'route-text-button'));
      if (allowed(d, 'removeLocation')) append(location, named(api, state, d, 'removeLocation', text(state, 'removeLocation', 'Remove location'), undefined, 'route-text-button route-muted'));
    }
    var sending = d.pending && state.busy;
    var sendingLabel = text(state, 'sending', text(state, 'loading', 'Sending…'));
    if (sending) append(box, api.el('p', 'route-note route-sending-note', sendingLabel));
    else if (d.pending) append(box, api.el('p', 'route-pending-note', text(state, 'pendingPost', 'Submission is unconfirmed. Retry to check its result without duplicating your post.')));
    append(box, api.el('p', 'route-note', text(state, 'draftSaved', 'Your draft is saved on this computer.')));
    append(box, named(api, state, d, 'publish', sending ? sendingLabel : text(state, d.pending ? 'retryPublish' : 'publish', d.pending ? 'Retry submission' : 'Share'), undefined, 'route-primary route-publish'));
    if (allowed(d, 'discardDraft')) append(box, named(api, state, d, 'discardDraft', text(state, d.confirmDiscard ? 'confirmDiscard' : 'discardDraft', d.confirmDiscard ? 'Confirm discard' : 'Discard draft'), undefined, 'route-text-button route-discard'));
  }
  function story(state, api) {
    var s = state.story;
    if (!s) { empty(api, state, text(state, 'loading', 'Loading…')); return; }
    var stage = append(api.content, api.el('div', 'route-story-stage')); stage.style.height = Math.max(320, (state.rect && state.rect.height || 640) - 54) + 'px';
    var photo = append(stage, api.el('div', 'route-story-photo')); photo.setAttribute('role', 'img'); photo.setAttribute('aria-label', s.caption || s.author.displayName); api.loadMedia(photo, s.imageUrl, s.mediaKey, '');
    var taps = append(stage, api.el('div', 'route-story-taps'));
    [[-1, 'previous', 'Previous'], [1, 'next', 'Next']].forEach(function (entry) {
      var tap = action(api, state, s, 'nextStory', text(state, entry[1], entry[2]), null, entry[0], 'route-story-tap'); lock(tap, state.busy || s.confirmDelete || !allowed(s, 'nextStory')); append(taps, tap);
    });
    var head = append(stage, api.el('div', 'route-story-top'));
    var progress = append(head, api.el('div', 'route-story-progress')); progress.setAttribute('role', 'progressbar'); progress.setAttribute('aria-valuemin', '0'); progress.setAttribute('aria-valuemax', '100');
    var fill = append(progress, api.el('span', 'route-story-progress-fill')); fill.setAttribute('data-role', 'story-fill'); fill.style.width = bound(s.progress * 100, 100) + '%'; progress.setAttribute('aria-valuenow', bound(s.progress * 100, 100));
    var author = append(head, api.el('div', 'route-story-author')); append(author, api.avatar(s.author, true));
    var identity = append(author, api.el('div', 'route-story-identity')); var name = append(identity, api.el('div', 'route-story-name')); api.authorName(name, s.author); append(identity, api.el('span', 'route-story-age', api.age(s.createdAt, state)));
    if (s.own && allowed(s, 'deleteStory')) append(author, named(api, state, s, 'deleteStory', text(state, 'deleteStory', 'Delete story'), undefined, 'route-story-option'));
    if (!s.own && allowed(s, 'report')) append(author, named(api, state, s, 'report', text(state, 'report', 'Report'), undefined, 'route-story-option'));
    var bottom = append(stage, api.el('div', 'route-story-bottom'));
    if (s.caption) append(bottom, api.el('p', 'route-story-caption', s.caption));
    if (s.expiresText) append(bottom, api.el('span', 'route-story-expiry', s.expiresText));
    if (s.confirmDelete) {
      var shade = append(stage, api.el('div', 'route-story-dialog-shade'));
      var dialog = append(shade, api.el('div', 'route-story-dialog')); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
      append(dialog, api.el('strong', '', text(state, 'deleteStory', 'Delete story')));
      if (allowed(s, 'deleteStory')) append(dialog, named(api, state, s, 'deleteStory', text(state, 'confirmDelete', 'Confirm deletion'), undefined, 'route-primary route-delete'));
      if (allowed(s, 'cancelDeleteStory')) append(dialog, named(api, state, s, 'cancelDeleteStory', text(state, 'cancel', 'Cancel'), undefined, 'route-secondary'));
    }
  }
  function post(state, api) {
    var p = state.post; if (!p) { empty(api, state, text(state, 'loading', 'Loading…')); return; }
    var article = append(api.content, api.el('article', 'route-post'));
    var header = append(article, api.el('div', 'post-head')); append(header, api.avatar(p.author, true));
    var byline = append(header, api.el('div', 'byline')); var author = api.button('profile', p.author.displayName, null, p.author.id, undefined, 'plain'); api.authorName(author, p.author); append(byline, author);
    if (p.location) append(byline, api.captionButton('locationFeed', p.location.name, p.id, 'place')); else append(byline, api.el('span', 'place', '@' + p.author.username));
    append(header, api.button('postMenu', text(state, 'postMenu', 'Post options'), 'more', p.id));
    var photo = append(article, api.el('div', 'route-full-photo live-photo-pending')); var width = state.rect && state.rect.width || 336;
    photo.style.height = Math.min(480, Math.max(140, width * (p.height || 1) / Math.max(1, p.width || 1))) + 'px';
    api.loadMedia(photo, p.imageUrl, p.mediaKey, text(state, 'photoEditUnavailable', 'Photo unavailable'), text(state, 'loading', '…'));
    if (p.photoCount > 1) {
      var strip = append(article, api.el('div', 'route-album-picker'));
      for (var i = 1; i <= Math.min(p.photoCount, 5); i++) {
        var choice = api.button('albumPhoto', i + ' / ' + p.photoCount, null, p.id, i, 'route-album-choice' + (i === p.photoIndex ? ' active' : ''));
        choice.textContent = String(i); choice.setAttribute('aria-pressed', i === p.photoIndex ? 'true' : 'false'); append(strip, choice);
      }
    }
    var actions = append(article, api.el('div', 'post-actions'));
    var like = api.button('like', text(state, 'like', 'Like'), 'heart', p.id, undefined, 'like' + (p.liked ? ' liked' : '')); like.setAttribute('aria-pressed', p.liked ? 'true' : 'false'); append(like, api.el('span', 'count', p.likes || 0)); append(actions, like);
    var comments = api.button('comments', text(state, 'comments', 'Comments'), 'comment', p.id, undefined, 'comments'); append(comments, api.el('span', 'count', p.comments || 0)); append(actions, comments);
    var save = api.button(state.features && state.features.collections ? 'chooseCollection' : 'savePost', text(state, 'savePost', 'Save'), 'bookmark', p.id, undefined, 'save' + (p.saved ? ' saved' : '')); save.setAttribute('aria-pressed', p.saved ? 'true' : 'false'); append(actions, save);
    if (p.caption) { var caption = append(article, api.el('p', 'post-caption')); caption.setAttribute('cohinline', ''); append(caption, api.el('b', '', p.author.displayName + '\u00a0')); append(caption, document.createTextNode(p.caption)); }
    append(article, api.el('div', 'post-time', api.age(p.createdAt, state)));
  }
  function locations(state, api) {
    var box = append(api.content, api.el('div', 'route-locations'));
    append(box, api.el('h2', '', text(state, 'locationsTitle', 'Places in your current city')));
    append(box, api.el('p', 'route-note', text(state, 'locationPrivacy', 'This is an in-game location, not your real address.')));
    var places = state.locations || [];
    places.forEach(function (place) {
      var item = api.button('setLocation', place.name, null, place.id, undefined, 'route-location-option' + (place.current ? ' current' : ''));
      lock(item, state.busy); var marker = append(item, api.el('span', 'route-location-mark')); append(marker, api.icon('pin'));
      var copy = append(item, api.el('span', 'route-location-copy')); append(copy, api.el('strong', '', place.name));
      if (place.current) append(copy, api.el('small', '', text(state, 'currentLocation', 'Current location')));
      append(item, api.el('span', 'route-chevron', '›')); append(box, item);
    });
    if (!places.length) append(box, api.el('p', 'route-empty', text(state, state.busy ? 'loading' : 'locationsEmpty', state.busy ? 'Loading…' : 'Game locations are unavailable.')));
  }
  function byRole(api, name) { var nodes = api.content.querySelectorAll('[data-role="' + name + '"]'); return nodes[0]; }
  function update(state, api) {
    if (api.content.getAttribute('data-phone-route') !== state.route) return false;
    if (state.route === 'story' && state.story) {
      var fill = byRole(api, 'story-fill'); if (fill) { var progress = bound(state.story.progress * 100, 100); fill.style.width = progress + '%'; fill.parentNode.setAttribute('aria-valuenow', progress); }
    }
    if (state.route === 'profile' && state.profile && state.profile.creatorPower) {
      var power = state.profile.creatorPower, bar = byRole(api, 'creator-fill'), title = byRole(api, 'creator-label'), status = byRole(api, 'creator-status'), button = byRole(api, 'creator-button');
      if (bar) bar.style.width = bound(power.charge, 100) + '%'; if (title) title.textContent = power.label || ''; if (status) status.textContent = power.status || ''; if (button) lock(button, state.busy || !power.enabled);
    }
    return true;
  }
  function render(state, api) {
    if (!state || !routes[state.route]) return false;
    api.content.className = 'phone-route route-' + state.route; api.content.setAttribute('data-phone-route', state.route);
    ({ profile: profile, create: create, story: story, post: post, locations: locations })[state.route](state, api);
    var names = { profile: ['profile', 'Profile'], create: [state.draft && state.draft.kind === 'story' ? 'newStory' : 'newPost', state.draft && state.draft.kind === 'story' ? 'New story' : 'New post'], story: ['story', 'Story'], post: ['publication', 'Post'], locations: ['chooseLocation', 'Add location'] };
    return { title: text(state, names[state.route][0], names[state.route][1]), hideNav: state.route === 'story' || state.route === 'post' || state.route === 'locations', dark: state.route === 'story' };
  }
  window.ZoigramPhoneRoutes = { supported: function (route) { return routes[route] === true; }, render: render, update: update };
})();
