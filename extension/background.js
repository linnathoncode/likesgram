// Opens the viewer when the toolbar icon is clicked, and cleans up its framing rule when the tab closes.
chrome.action.onClicked.addListener(function () {
  chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
});

chrome.tabs.onRemoved.addListener(function (tabId) {
  chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [tabId] }).catch(function () {});
});
