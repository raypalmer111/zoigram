/* Phone action sheets. Lua supplies every permitted item and owns confirmation. */
(function () {
  'use strict';
  var actions = { editPost: true, replacePhoto: true, pinPost: true, deletePost: true, report: true, savePost: true, removeFromCollection: true, block: true };
  var symbols = { editPost: 'edit', replacePhoto: 'image', pinPost: 'pin', deletePost: 'trash', report: 'flag', savePost: 'bookmark', removeFromCollection: 'bookmark', block: 'block' };
  function text(value) { return typeof value === 'string' ? value : ''; }
  function label(state, key, fallback) { return state.labels && text(state.labels[key]) || fallback; }
  function id(value) { return (typeof value === 'string' || typeof value === 'number') && /^[A-Za-z0-9_-]{1,128}$/.test(String(value)) ? String(value) : null; }
  function append(parent, node) { parent.appendChild(node); return node; }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function model(state) {
    var source = state && state.menu;
    if (!source || (source.kind !== 'post' && source.kind !== 'profile') || !id(source.id) || !Array.isArray(source.items)) return null;
    var menu = { kind: source.kind, id: id(source.id), title: text(source.title), description: text(source.description), dismissLabel: text(source.dismissLabel), confirm: source.confirm === true, profile: source.profile, items: [] };
    var seen = {};
    for (var i = 0; i < Math.min(source.items.length, 12); i++) {
      var item = source.items[i];
      if (!item || actions[item.action] !== true || !text(item.label)) continue;
      var target = item.id === undefined ? menu.id : id(item.id);
      if (!target || seen[item.action + ':' + target]) continue;
      seen[item.action + ':' + target] = true;
      menu.items.push({ action: item.action, id: target, label: text(item.label), danger: item.danger === true, disabled: item.disabled === true });
    }
    return menu;
  }
  function lock(node, busy) { node.disabled = busy || node.getAttribute('data-menu-disabled') === 'true'; node.setAttribute('aria-disabled', node.disabled ? 'true' : 'false'); }
  function control(api, menu, item, cls) {
    var node = api.button(item.action, item.label, null, item.id, undefined, cls);
    node.setAttribute('data-menu-control', 'true'); node.setAttribute('data-menu-disabled', item.disabled ? 'true' : 'false');
    return node;
  }
  function refresh(state, outlet) {
    var controls = outlet.querySelectorAll('[data-menu-control]');
    for (var i = 0; i < controls.length; i++) lock(controls[i], !!state.busy);
    var dialog = outlet.querySelectorAll('[data-menu-dialog]')[0];
    if (dialog) {
      dialog.setAttribute('aria-busy', state.busy ? 'true' : 'false');
      var height = state.rect && Number(state.rect.height);
      dialog.style.maxHeight = (isFinite(height) && height > 0 ? Math.max(120, Math.min(4096, height - 24)) : 600) + 'px';
    }
  }
  function render(state, api) {
    var outlet = api && api.content;
    if (!outlet) return false;
    var menu = model(state);
    if (!menu) { clear(outlet); outlet._zoigramMenuKey = null; outlet.setAttribute('aria-hidden', 'true'); return false; }
    menu.title = menu.title || label(state, 'postMenu', 'Options');
    menu.dismissLabel = menu.dismissLabel || label(state, 'cancel', 'Cancel');
    var key = JSON.stringify(menu);
    if (outlet._zoigramMenuKey !== key || !outlet.firstChild) {
      clear(outlet); outlet._zoigramMenuKey = key;
      var layer = append(outlet, api.el('div', 'phone-menu-layer'));
      layer.setAttribute('data-menu-kind', menu.kind); layer.setAttribute('data-menu-id', menu.id);
      var dismiss = { action: 'closeMenu', id: menu.id, label: menu.dismissLabel || label(state, 'cancel', 'Cancel') };
      var backdrop = append(layer, control(api, menu, dismiss, 'phone-menu-backdrop'));
      backdrop.setAttribute('tabindex', '-1');
      var panel = append(layer, api.el('section', 'phone-menu-sheet' + (menu.confirm ? ' phone-menu-confirm' : '')));
      panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('data-menu-dialog', 'true');
      panel.setAttribute('aria-label', menu.title || label(state, 'postMenu', 'Options'));
      append(panel, api.el('div', 'phone-menu-handle'));
      var heading = append(panel, api.el('div', 'phone-menu-heading'));
      append(heading, api.el('h2', 'phone-menu-title', menu.title || label(state, 'postMenu', 'Options')));
      if (menu.profile && id(menu.profile.id) && api.avatar && api.authorName) {
        var identity = append(heading, api.el('div', 'phone-menu-identity'));
        var avatar = api.avatar(menu.profile, true); avatar.className += ' phone-menu-avatar'; append(identity, avatar);
        var names = append(identity, api.el('div', 'phone-menu-person'));
        var name = append(names, api.el('div', 'phone-menu-name')); api.authorName(name, menu.profile);
        if (text(menu.profile.username)) append(names, api.el('span', 'phone-menu-username', '@' + menu.profile.username));
      }
      if (menu.description) append(heading, api.el('p', 'phone-menu-description', menu.description));
      var regular = [], dangerous = [];
      menu.items.forEach(function (item) { (item.danger ? dangerous : regular).push(item); });
      [regular, dangerous].forEach(function (items, groupIndex) {
        if (!items.length) return;
        var group = append(panel, api.el('div', 'phone-menu-group' + (groupIndex ? ' phone-menu-danger-group' : '')));
        items.forEach(function (item) {
          var node = control(api, menu, item, 'phone-menu-item' + (item.danger ? ' phone-menu-danger' : ''));
          var mark = append(node, api.el('span', 'phone-menu-icon')); append(mark, api.icon(symbols[item.action]));
          append(node, api.el('span', 'phone-menu-label', item.label)); append(group, node);
        });
      });
      var cancel = control(api, menu, dismiss, 'phone-menu-cancel'); cancel.textContent = dismiss.label; append(panel, cancel);
    }
    outlet.setAttribute('aria-hidden', 'false'); refresh(state, outlet);
    return { active: true, kind: menu.kind, id: menu.id, dismissAction: 'closeMenu' };
  }
  window.ZoigramPhoneMenus = { render: render, update: render };
}());
