/* DOM-only social pages. The shared phone host owns every input and action. */
(function () {
  'use strict';
  var routes = { notifications: true, conversations: true, messages: true, search: true, comments: true, report: true };
  function text(state, key, fallback) { return state.labels && state.labels[key] || fallback || ''; }
  function append(parent, child) { parent.appendChild(child); return child; }
  function lock(node, disabled) { node.disabled = !!disabled; node.setAttribute('data-route-disabled', disabled ? 'true' : 'false'); return node; }
  function control(api, state, name, label, icon, id, value, cls) { return lock(api.button(name, label, icon, id, value, cls || 'social-text-button'), state.busy); }
  function named(api, state, name, label, id, value, cls) { var node = control(api, state, name, label, null, id, value, cls); node.textContent = label; return node; }
  function count(value) { return (String(value || '').match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || []).length; }
  function identity(api, parent, person, cls) { var name = append(parent, api.el('span', cls || 'social-name')); api.authorName(name, person); return name; }
  function avatar(api, person) { var node = api.avatar(person); node.className += ' social-avatar'; return node; }
  function empty(api, parent, state, symbol, title, hint) {
    var box = append(parent, api.el('div', 'social-empty'));
    append(box, api.icon(symbol)); append(box, api.el('strong', '', text(state, title[0], title[1])));
    if (hint) append(box, api.el('p', '', text(state, hint[0], hint[1])));
  }
  function more(api, parent, state, action, label) { append(parent, named(api, state, action, label || text(state, 'more', 'Show more'), undefined, undefined, 'social-more')); }
  function tabs(api, parent, state, choices, current, action) {
    var group = append(parent, api.el('div', 'social-tabs')); group.setAttribute('role', 'group');
    choices.forEach(function (choice) {
      var node = named(api, state, action, text(state, choice[1], choice[2]), undefined, choice[0], 'social-tab' + (current === choice[0] ? ' active' : ''));
      node.style.width = (100 / choices.length) + '%'; node.setAttribute('aria-pressed', current === choice[0] ? 'true' : 'false'); append(group, node);
    });
  }
  function field(api, parent, state, name, placeholder, cls, rows) {
    var form = state.form, input = append(parent, api.el('textarea', cls || 'social-field'));
    input.rows = rows || 2; input.value = form && form.values && form.values[name] || '';
    input.setAttribute('data-form-field', name); input.setAttribute('data-form-id', form && form.id || '');
    input.setAttribute('aria-label', placeholder); input.setAttribute('placeholder', placeholder); input.setAttribute('spellcheck', 'false');
    lock(input, state.busy || !form || !form.id); return input;
  }
  function fieldState(api, state, input, name, submit, parent) {
    var counter = append(parent, api.el('span', 'social-field-count')); counter.setAttribute('data-field-count', name);
    submit.setAttribute('data-submit-field', name);
    function update() { refreshField(state, input, name, submit, counter); }
    input.addEventListener('input', update); update(); return update;
  }
  function refreshField(state, input, name, submit, counter) {
    var limit = state.form && state.form.limits && state.form.limits[name];
    var length = count(input.value), tooLong = typeof limit === 'number' && length > limit;
    counter.textContent = typeof limit === 'number' ? length + ' / ' + limit : '';
    counter.className = 'social-field-count' + (tooLong ? ' social-danger' : '');
    lock(submit, state.busy || !state.form || !state.form.id || !String(input.value).replace(/\s/g, '') || tooLong);
  }
  function notifications(state, api) {
    var data = state.social || {}, list = data.notifications || [], section = append(api.content, api.el('div', 'social-activity'));
    if (!list.length) empty(api, section, state, 'heart', ['noNotifications', 'No notifications yet'], ['noNotificationsHint', 'Likes, comments, mentions and follows will appear here.']);
    list.forEach(function (item) {
      var row = control(api, state, 'notification', item.text, null, item.id, undefined, 'social-row social-notification' + (!item.isRead ? ' unread' : ''));
      var photo = append(row, api.el('span', 'social-activity-avatar')); append(photo, avatar(api, item.actor));
      var symbol = item.kind === 'like' ? 'heart' : item.kind === 'comment' || item.kind === 'mention' ? 'comment' : 'user';
      var badge = append(photo, api.el('span', 'social-kind ' + symbol)); append(badge, api.icon(symbol));
      var copy = append(row, api.el('span', 'social-copy'));
      append(copy, api.el('span', 'social-notification-text', item.text));
      append(copy, api.el('span', 'social-subtitle', '@' + item.actor.username + ' · ' + api.age(item.createdAt, state)));
      if (!item.isRead) append(row, api.el('span', 'social-unread-dot'));
      append(section, row);
    });
    if (data.hasMore) more(api, section, state, 'moreNotifications');
  }
  function conversations(state, api) {
    var data = state.social || {}, list = data.conversations || [], section = append(api.content, api.el('div', 'social-inbox'));
    tabs(api, section, state, [['all', 'all', 'All'], ['unread', 'unread', 'Unread']], data.filter || 'all', 'conversationFilter');
    if (!list.length) empty(api, section, state, 'mail', data.filter === 'unread' ? ['allRead', 'All caught up'] : ['noMessages', 'No messages yet'], data.filter === 'unread' ? ['noUnreadHint', 'New messages will appear here.'] : ['noMessagesHint', 'Message a player from their profile.']);
    list.forEach(function (item) {
      var unread = Number(item.unread) > 0, row = control(api, state, 'conversation', item.participant.displayName, null, item.id, undefined, 'social-row social-conversation' + (unread ? ' unread' : ''));
      append(row, avatar(api, item.participant));
      var copy = append(row, api.el('span', 'social-copy')); identity(api, copy, item.participant); append(copy, api.el('span', 'social-preview', item.preview));
      var meta = append(row, api.el('span', 'social-meta')); append(meta, api.el('span', 'social-age', api.age(item.createdAt, state)));
      if (unread) append(meta, api.el('span', 'social-unread-count', Number(item.unread) > 99 ? '99+' : item.unread));
      append(section, row);
    });
    if (data.hasMore) more(api, section, state, 'moreConversations');
  }
  function scrolling(api, parent, state) {
    var scroll = append(parent, api.el('div', 'social-scroll')); scroll.setAttribute('data-social-scroll', state.route);
    return scroll;
  }
  function messages(state, api) {
    var data = state.social || {}, list = data.messages || [], shell = append(api.content, api.el('div', 'social-thread-shell'));
    if (data.peer) {
      var peer = control(api, state, 'profile', data.peer.displayName, null, data.peer.id, undefined, 'social-thread-peer');
      append(peer, avatar(api, data.peer)); var copy = append(peer, api.el('span', 'social-copy')); identity(api, copy, data.peer); append(copy, api.el('span', 'social-subtitle', '@' + data.peer.username));
      append(peer, api.icon('chevronRight')); append(shell, peer);
    }
    var transcript = scrolling(api, shell, state);
    if (data.hasMore) more(api, transcript, state, 'moreMessages', text(state, 'earlierMessages', 'Show earlier messages'));
    if (!list.length) empty(api, transcript, state, 'comment', ['startConversation', 'Start a conversation'], ['firstMessage', 'Send the first message.']);
    list.forEach(function (item) {
      var row = append(transcript, api.el('div', 'social-message-row' + (item.outgoing ? ' outgoing' : ''))); row.setAttribute('data-message-id', item.id);
      var bubble = append(row, api.el('div', 'social-message-bubble')); append(bubble, api.el('p', 'social-message-text', item.text));
      var meta = append(bubble, api.el('span', 'social-message-meta')); append(meta, api.el('span', '', api.age(item.createdAt, state)));
      if (item.outgoing && item.recipientRead === true) { var read = append(meta, api.icon('check')); read.className += ' social-read'; }
    });
    var composer = append(shell, api.el('div', 'social-message-composer')), row = append(composer, api.el('div', 'social-compose-row'));
    append(row, control(api, state, 'location', text(state, 'sendLocation', 'Send location'), 'pin', undefined, undefined, 'social-location-button'));
    var input = field(api, row, state, 'message', text(state, 'messagePlaceholder', 'Your message'), 'social-message-input', 2);
    var send = control(api, state, 'sendMessage', text(state, 'send', 'Send'), 'send', undefined, undefined, 'social-send'); append(row, send);
    var footer = append(composer, api.el('div', 'social-composer-meta')); fieldState(api, state, input, 'message', send, footer);
  }
  function search(state, api) {
    var data = state.social || {}, kind = data.searchKind || 'people', section = append(api.content, api.el('div', 'social-search'));
    var tools = append(section, api.el('div', 'social-search-tools'));
    var row = append(tools, api.el('div', 'social-search-row')); append(row, api.icon('search'));
    var input = field(api, row, state, 'search', text(state, kind === 'people' ? 'searchPeoplePlaceholder' : 'searchPostsPlaceholder', kind === 'people' ? 'Name or @ID' : 'Caption or #tag'), 'social-search-input', 1);
    var submit = named(api, state, 'runSearch', text(state, 'find', 'Search'), undefined, undefined, 'social-search-submit'); append(row, submit);
    var meta = append(tools, api.el('div', 'social-search-meta')); fieldState(api, state, input, 'search', submit, meta);
    if (state.features && state.features.postSearch) tabs(api, tools, state, [['people', 'people', 'People'], ['posts', 'posts', 'Posts'], ['tags', 'tags', '#Tags']], kind, 'searchKind');
    if (!data.performed) empty(api, section, state, 'search', ['search', 'Search'], ['searchHint', 'Find an author and follow their photos.']);
    else if (kind === 'people') {
      var people = data.searchResults || [];
      if (!people.length) empty(api, section, state, 'user', ['noPeople', 'No people found'], ['noPeopleHint', 'Try another name or ID.']);
      people.forEach(function (person) {
        var row = control(api, state, 'profile', person.displayName, null, person.id, undefined, 'social-row social-person'); append(row, avatar(api, person));
        var copy = append(row, api.el('span', 'social-copy')); identity(api, copy, person); append(copy, api.el('span', 'social-subtitle', '@' + person.username));
        var activity = api.presenceText(person, state);
        if (activity) append(copy, api.el('span', 'presence-caption', activity));
        append(row, api.icon('chevronRight')); append(section, row);
      });
    } else {
      var posts = state.posts || [];
      if (!posts.length) empty(api, section, state, 'search', ['noPosts', 'Nothing found'], ['noPostsHint', 'Try a different caption or tag.']);
      posts.forEach(function (post) { if (api.renderPost) api.renderPost(post, state, section); });
    }
    if (data.hasMore) more(api, section, state, 'moreSearch');
  }
  function comments(state, api) {
    var data = state.social || {}, list = data.comments || [], shell = append(api.content, api.el('div', 'social-comments-shell'));
    var transcript = scrolling(api, shell, state);
    if (data.focusCommentId) append(transcript, named(api, state, 'allComments', text(state, 'allComments', 'Show all comments'), undefined, undefined, 'social-more'));
    if (!list.length) empty(api, transcript, state, 'comment', ['noComments', 'Start the conversation'], ['noCommentsHint', 'Be the first to leave a comment.']);
    list.forEach(function (item) {
      var row = append(transcript, api.el('div', 'social-comment-row' + (item.focused ? ' focused' : '')));
      var person = control(api, state, 'profile', item.author.displayName, null, item.author.id, undefined, 'social-comment-avatar'); append(person, avatar(api, item.author)); append(row, person);
      var copy = append(row, api.el('div', 'social-copy'));
      if (item.focused) append(copy, api.el('span', 'social-focused-note', text(state, 'mentionFocused', 'You were mentioned in this comment.')));
      var byline = control(api, state, 'profile', item.author.displayName, null, item.author.id, undefined, 'social-comment-author'); identity(api, byline, item.author); append(copy, byline);
      append(copy, api.el('p', 'social-comment-text', item.text));
      var action = item.own ? 'deleteComment' : 'report', label = text(state, item.own ? 'delete' : 'report', item.own ? 'Delete' : 'Report');
      var option = control(api, state, action, label, item.own ? 'trash' : 'flag', item.id, undefined, 'social-comment-option'); append(option, api.el('span', '', label)); append(copy, option);
    });
    if (data.hasMore) more(api, transcript, state, 'moreComments');
    var composer = append(shell, api.el('div', 'social-comment-composer')), row = append(composer, api.el('div', 'social-compose-row'));
    var input = field(api, row, state, 'comment', text(state, 'commentPlaceholder', 'Your comment'), 'social-comment-input', 2);
    var send = control(api, state, 'reply', text(state, 'send', 'Send'), 'send', undefined, undefined, 'social-send'); append(row, send);
    var footer = append(composer, api.el('div', 'social-composer-meta')); append(footer, api.el('span', 'social-mention-hint', text(state, 'mentionHint', 'Mention a player with @ID.'))); fieldState(api, state, input, 'comment', send, footer);
  }
  function report(state, api) {
    var box = append(api.content, api.el('div', 'social-report')), emblem = append(box, api.el('div', 'social-report-emblem')); append(emblem, api.icon('flag'));
    append(box, api.el('h2', '', text(state, 'reportTitle', 'Send a report')));
    append(box, api.el('p', 'social-report-privacy', text(state, 'reportPrivacy', 'Only the owner of Zoigram will receive this report. The player will not see who sent it.')));
    var label = append(box, api.el('label', 'social-report-field')); append(label, api.el('span', 'social-field-title', text(state, 'reportReason', 'What happened?')));
    var input = field(api, label, state, 'reason', text(state, 'reportReason', 'What happened?'), 'social-report-input', 6);
    var meta = append(label, api.el('div', 'social-composer-meta'));
    var send = named(api, state, 'sendReport', text(state, 'sendReport', 'Send report'), undefined, undefined, 'social-primary'); append(box, send); fieldState(api, state, input, 'reason', send, meta);
    append(box, named(api, state, 'back', text(state, 'cancel', 'Cancel'), undefined, undefined, 'social-cancel'));
  }
  function update(state, api) {
    if (!state || !routes[state.route] || api.content.getAttribute('data-phone-route') !== state.route) return false;
    ['message', 'search', 'comment', 'reason'].forEach(function (name) {
      var input = api.content.querySelectorAll('[data-form-field="' + name + '"]')[0], submit = api.content.querySelectorAll('[data-submit-field="' + name + '"]')[0], counter = api.content.querySelectorAll('[data-field-count="' + name + '"]')[0];
      if (input && submit && counter) refreshField(state, input, name, submit, counter);
    });
    return true;
  }
  function render(state, api) {
    if (!state || !routes[state.route]) return false;
    api.content.className = 'phone-route social-route social-' + state.route; api.content.setAttribute('data-phone-route', state.route);
    ({ notifications: notifications, conversations: conversations, messages: messages, search: search, comments: comments, report: report })[state.route](state, api);
    var names = { notifications: ['notifications', 'Activity'], conversations: ['conversations', 'Messages'], messages: ['messages', 'Messages'], search: ['search', 'Search'], comments: ['comments', 'Comments'], report: ['report', 'Report'] };
    return { title: text(state, names[state.route][0], names[state.route][1]), hideNav: state.route !== 'search', hideHeaderActions: state.route === 'messages' || state.route === 'comments' || state.route === 'report', dark: false, contentClass: api.content.className };
  }
  window.ZoigramSocialRoutes = { supported: function (route) { return routes[route] === true; }, render: render, update: update };
})();
