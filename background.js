// Opens the viewer when the toolbar icon is clicked, and removes the Likesgram tab's rules
// (framing/images and login, see src/app.js) when that tab closes.
chrome.action.onClicked.addListener(function () {
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  chrome.declarativeNetRequest.getSessionRules().then(function (rules) {
    var ids = rules
      .filter(function (r) { return r.condition && (r.condition.tabIds || []).indexOf(tabId) >= 0; })
      .map(function (r) { return r.id; });
    if (ids.length) return chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
  }).catch(function () {});
});
