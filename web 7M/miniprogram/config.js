// 小程序后端地址与扩展接口契约配置（与网页端保持同一套后端路由）。
//
// 三种用法（从本地到体验版）：
//   1. 开发者工具本地预览：保持 127.0.0.1:8080，后端跑在本机即可；
//   2. 手机真机预览/体验版：改成电脑的局域网 IP，如 http://192.168.1.5:8080；
//   3. 公网正式版：改成已备案的 https:// 域名（需在公众平台配置 request 合法域名）。
//
// 不改代码也能切换：进小程序「我的」页点「设置后端地址」，存在本地，重启保留。
module.exports = {
  baseURL: 'http://127.0.0.1:8080',
  endpoints: {
    campaign: '/api/campaign',
    productQa: '/api/product/qa',
    productQaAnswer: '/api/product/qa/answer',
    productPrice: '/api/product/price',
    recognizePhoto: '/api/ai/recognize-photo',
    follows: '/api/follows',
    follow: '/api/follow',
    campusVerify: '/api/verify/campus',
    handoverCode: '/api/order/handover-code',
    verifyHandoverCode: '/api/order/verify-code',
    reportNoShow: '/api/order/no-show',
    searchMessages: '/api/messages/search',
    reopenSold: '/api/product/reopen-sold',
    editProduct: '/api/product/edit',
    productWaitlist: '/api/product/waitlist',
    blocks: '/api/blocks',
    myWants: '/api/my-wants',
    closeWant: '/api/want/close',
    notifyPrefs: '/api/notify/prefs',
    isbnLookup: '/api/books/isbn',
    uploadMedia: '/api/upload/media',
    lockers: '/api/lockers',
    lockerDeposit: '/api/order/locker/deposit',
    lockerPickup: '/api/order/locker/pickup',
    ecoFeed: '/api/eco',
    ecoCreate: '/api/eco/create',
    ecoJoin: '/api/eco/join',
    carbonMe: '/api/carbon/me',
    carbonLeaderboard: '/api/carbon/leaderboard',
    carbonRedeem: '/api/carbon/redeem',
    inviteClaim: '/api/invite/claim',
    charity: '/api/charity',
    verifiedServices: '/api/services/verified',
    campuses: '/api/campuses',
  },
};
