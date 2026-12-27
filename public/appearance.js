document.documentElement.dataset.theme = localStorage.getItem('moff.theme') || 'system'
document.documentElement.lang = localStorage.getItem('moff.language') || 'zh-TW'
if (window.MoffAndroid) document.documentElement.dataset.android = 'true'
