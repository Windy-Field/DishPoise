// 短消息固定在底部，时长单位为毫秒。提示显示时仍能操作页面
var TOAST_OPTIONS = { position: "bottom", duration: 2600, forbidClick: false };

/* 各页共用的菜谱、当前选择和用户信息只读一次，避免页面之间出现不同的副本 */
function createInitialAppData() {
  var loadedRecipes = loadUserRecipesList();
  var loadedAccount = loadUserAccountState();
  var initialRecipeId = "";
  if (loadedRecipes.length > 0) {
    initialRecipeId = loadedRecipes[0].id;
  }

  return {
    activeTab: "home",
    recipes: loadedRecipes,
    activeRecipeId: initialRecipeId,
    accountState: loadedAccount,
    currentServings: loadedAccount.defaultServings,
    selectedRegionProvinceName: loadedAccount.regionProvince || DEFAULT_ACCOUNT_STATE.regionProvince,
    ingredientCatalog: INGREDIENT_CATALOG_OPTIONS
  };
}

/* 用户取消确认框时保留现有数据 */
function handleCancelDialogNoop() {
}

/* 三种需要确认的操作使用相同的提示样式，确认后才执行传入的函数 */
function confirmChange(title, message, buttonText, onConfirm) {
  var dialog = vant.showConfirmDialog({
    title: title,
    message: message,
    confirmButtonText: buttonText,
    confirmButtonColor: "#B44A28"
  });
  dialog.then(onConfirm, handleCancelDialogNoop);
}

/* Vue 将各模块的状态、计算属性和事件合并到同一个页面实例 */
var zaoweiAppConfig = {
  data: createInitialAppData,
  mixins: [
    createNavigationView(),
    createUpdateView(),
    createLibraryView(),
    createKitchenView(),
    createKitchenToolsView(),
    createKitchenFlowView(),
    createMealReminderView(),
    createCookingPlanView(),
    createHomeView(),
    createHomeSearchView(),
    createMarketView(),
    createCookingView(),
    createTimerView(),
    createStepMarqueeView(),
    createTasteView(),
    createHistoryView(),
    createProfileView(),
    createKitchenSyncView(),
    createExtraSyncView(),
    createKitchenBackupView(),
    createAccountView(),
    createFeedbackView(),
    createRegionView(),
    createStudioView(),
    createTutorialView(),
    createCreationView(),
    createFoodPickerView(),
    createEditorView()
  ],
  mounted: startPressFeedback,
  beforeUnmount: stopPressFeedback
};

var zaoweiVueApp = Vue.createApp(zaoweiAppConfig);
zaoweiVueApp.use(vant);
zaoweiVueApp.directive("sheet-motion", sheetMotion);
zaoweiVueApp.directive("nav-name", navNameDirective);
vant.setToastDefaultOptions(TOAST_OPTIONS);
zaoweiVueApp.component("meal-rating", createRatingControl());
zaoweiVueApp.component("md-text", createMarkdownText());
zaoweiVueApp.component("seasoning-dose", createSeasoningDose());
zaoweiVueApp.component("cooking-film", createCookingFilm());
zaoweiVueApp.component("taste-range", createTasteRangeControl());
zaoweiVueApp.mount("#app");
