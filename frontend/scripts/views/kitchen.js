/* 管理冰箱、一周菜单和购物清单，共用同一份食材和菜谱编号 */
function createKitchenView() {
  // 新增食材时先填入的克重，以及搜索框下面显示的建议条数
  var defaultGrams = 500;
  var suggestionLimit = 8;

  /* 重新打开应用时恢复用户的库存和未来七天安排 */
  function kitchenState() {
    var days = buildMealDays();
    var settings = readStoredJson(KITCHEN_KEYS.dinner) || {};
    var dinner = dinnerForDay(settings, days[0].key);
    return {
      kitchenOpen: false,
      kitchenTab: "stock",
      stock: stockByForm(readStoredJson(KITCHEN_KEYS.stock) || []),
      plan: readStoredJson(KITCHEN_KEYS.plan) || [],
      checks: readStoredJson(KITCHEN_KEYS.checks) || {},
      foodName: "",
      foodGrams: defaultGrams,
      days: days,
      selectedDay: days[0].key,
      dinnerSettings: settings,
      dinnerTime: dinner.time,
      cookingDate: "",
      pendingDish: null,
      fridgeOnly: false,
      weekShopping: true
    };
  }

  /* 写入失败时回到最近保存的版本，避免把临时的采购状态当成已保存 */
  function saveKitchenList(field) {
    if (saveExtraPart(field, this[field])) {
      return true;
    }
    var source = deviceKitchenExtras();
    if (extraSyncActive()) {
      source = activeKitchen.cache.local;
    }
    var fallback = [];
    if (field === "checks") {
      fallback = {};
    }
    this[field] = clonePlainData(source[field] || fallback);
    if (field === "stock") {
      this.stock = stockByForm(this.stock);
    }
    vant.showToast("本次修改未保存，请检查数据或本机空间");
    return false;
  }

  /* 仅在库存发生变化时更新查找表 */
  function computeStockIndex() {
    return indexStock(this.stock);
  }

  /* 按名称提供标准食材和常用食材供点选 */
  function ingredientSuggestions() {
    var result = [];
    var keyword = markdownText(this.foodName);
    for (var index = 0; index < this.ingredientCatalog.length; index = index + 1) {
      var item = this.ingredientCatalog[index];
      if (item.name.includes(keyword)) {
        result.push(item);
      }
      if (result.length === suggestionLimit) {
        break;
      }
    }
    return result;
  }

  /* 点选常用食材时带回已有数量，防止误用默认克重覆盖库存 */
  function selectFood(food) {
    this.foodName = food.name;
    this.foodGrams = this.stockIndex[kitchenIngredientId(food.name)] || defaultGrams;
  }

  /* 结束冰箱反查，恢复完整推荐列表 */
  function clearStockSearch() {
    this.fridgeOnly = false;
  }

  /* 切换菜单日期时也更新单日购物清单 */
  function selectDay(day) {
    this.selectedDay = day.key;
    if (this.kitchenTab === "shop") {
      this.weekShopping = false;
    }
  }

  /* 在单日采购和整周采购之间切换 */
  function toggleShoppingScope() {
    this.weekShopping = !this.weekShopping;
  }

  /* 同一食材再次录入时更新当前总量 */
  function saveStock() {
    var name = markdownText(this.foodName);
    var grams = Number(this.foodGrams);
    if (!name || !Number.isFinite(grams) || grams <= 0 || grams > STOCK_GRAMS_LIMIT) {
      vant.showToast("请填写食材和有效克重");
      return;
    }
    var id = kitchenIngredientId(name);
    var found = null;
    for (var index = 0; index < this.stock.length; index = index + 1) {
      if (this.stock[index].id === id) {
        found = this.stock[index];
        break;
      }
    }
    if (found) {
      found.grams = grams;
      found.name = name;
    } else {
      found = { id: id, name: name, grams: grams };
      this.stock.push(found);
    }
    storeMarkdown(found, "name", this.foodName);
    if (!this.saveKitchenList("stock")) {
      return;
    }
    this.foodName = "";
    this.foodGrams = defaultGrams;
  }

  /* 选择现有食材后可直接修改余量 */
  function editStock(item) {
    this.foodName = item.nameMarkdown || item.name;
    this.foodGrams = item.grams;
  }

  /* 删除库存时同步刷新推荐和购物清单 */
  function removeStock(index) {
    this.stock.splice(index, 1);
    if (!this.saveKitchenList("stock")) {
      return;
    }
    if (!this.stock.length) {
      this.fridgeOnly = false;
    }
  }

  /* 每次打开工具时刷新跨午夜的日期，保留仍在本周的选择 */
  function openKitchen(tab, recipe) {
    this.days = buildMealDays();
    if (!this.weekDates.includes(this.selectedDay)) {
      this.selectedDay = this.days[0].key;
    }
    this.planSearch = "";
    this.choosingDuration = false;
    this.planScope = "all";
    this.choosingMeal = false;
    this.pendingDish = recipe || null;
    this.kitchenTab = tab;
    this.kitchenOpen = true;
  }

  /* 冰箱反查显示至少含一种已有食材的菜谱 */
  function searchStock() {
    this.handleResetHomeFilters();
    this.activeTab = "home";
    this.fridgeOnly = true;
    this.kitchenOpen = false;
  }

  /* 提供菜单日期集合，跨周时不把旧清单算入本周 */
  function weekDates() {
    var dates = [];
    for (var index = 0; index < this.days.length; index = index + 1) {
      dates.push(this.days[index].key);
    }
    return dates;
  }

  /* 恢复菜单关联的菜谱，暂未载入和已经删除的菜谱仍可移出菜单 */
  function weekMeals() {
    var meals = [];
    for (var index = 0; index < this.plan.length; index = index + 1) {
      var item = this.plan[index];
      if (!this.weekDates.includes(item.date)) {
        continue;
      }
      var recipe = this.dishIndex[item.recipeId];
      var name = item.name;
      if (recipe) {
        name = recipe.name;
      }
      var done = this.checks[mealDoneKey(item.date, item.recipeId)] === true;
      meals.push({
        date: item.date, name: name, servings: item.servings, done: done,
        recipe: recipe, index: index, recipeId: item.recipeId
      });
    }
    return meals;
  }

  /* 标出已经删除的菜谱，避免用户把部分清单当作整周用量 */
  function missingMealCount() {
    var missing = 0;
    for (var index = 0; index < this.weekMeals.length; index = index + 1) {
      if (!this.weekMeals[index].recipe) {
        missing = missing + 1;
      }
    }
    return missing;
  }

  /* 只展示所选日期的菜品 */
  function dayMeals() {
    var result = [];
    for (var index = 0; index < this.weekMeals.length; index = index + 1) {
      var meal = this.weekMeals[index];
      if (meal.date === this.selectedDay) {
        result.push(meal);
      }
    }
    return result;
  }

  /* 不覆盖已有安排，同一天的同一道菜只加一次 */
  function addMeal(candidate, servings) {
    var dish = candidate || this.pendingDish;
    if (!dish) {
      return;
    }
    for (var index = 0; index < this.dayMeals.length; index = index + 1) {
      if (this.dayMeals[index].recipeId === dish.id) {
        vant.showToast("当天已安排这道菜");
        return;
      }
    }
    if (hasAvoidedIngredient(dish, this.userTasteProfile.avoidIngredientIds)) {
      vant.showToast("这道菜含有忌口食材");
      return;
    }
    this.plan.push({
      date: this.selectedDay, recipeId: dish.id, name: dish.name, servings: servings || this.currentServings
    });
    if (!this.saveKitchenList("plan")) {
      return;
    }
    this.removeQuickTask(this.selectedDay, dish.id);
    this.pendingDish = null;
    this.planSearch = "";
    this.choosingMeal = false;
    vant.showToast("已加入菜单");
  }

  /* 移除一道菜或修改该菜的份数后，购物清单会自动重算 */
  function changeMeal(meal, difference) {
    var item = this.plan[meal.index];
    if (difference === 0) {
      var plan = this.plan.slice();
      plan.splice(meal.index, 1);
      var checks = Object.assign({}, this.checks);
      delete checks[mealDoneKey(meal.date, meal.recipeId)];
      this.commitKitchenPair("plan", plan, checks);
      return;
    }
    var servings = item.servings + difference;
    if (servings < PROFILE_LIMITS.minServings || servings > PROFILE_LIMITS.maxServings) {
      return;
    }
    item.servings = servings;
    this.saveKitchenList("plan");
  }

  /* 使用全库推荐，只给没有安排的日期补一道菜 */
  function fillWeek() {
    var additions = suggestWeek(
      this.baseRanking.entries, this.days, this.timedMeals,
      this.accountState.defaultServings, this.accountState.dailyBudgetYuan, this.stockIndex
    );
    if (!additions.length) {
      vant.showToast("没有可补充的菜单");
      return;
    }
    this.plan = this.plan.concat(additions);
    if (!this.saveKitchenList("plan")) {
      return;
    }
    vant.showToast("已补充 " + additions.length + " 天的菜单");
  }

  /* 查找下一次采购需要的食材 */
  function shoppingRows() {
    var rows = this.dayShortages;
    if (this.weekShopping) {
      rows = buildShoppingList(this.weekMeals, this.stockIndex);
    }
    var combined = includeHandwritten(rows, this.handwritten);
    return priceShoppingRows(combined, this.marketPrices);
  }

  /* 清单范围不同，勾选记录也分开保存 */
  function shoppingKey() {
    if (this.weekShopping) {
      return "week/" + this.weekDates[0];
    }
    return "day/" + this.selectedDay;
  }

  /* 勾选已购买的食材，需求量变化后自动恢复待买状态 */
  function togglePurchase(row) {
    if (row.handwritten) {
      var shopping = clonePlainData(this.handwritten);
      var item = findRecipeInList(shopping, row.id);
      if (item.checkedGrams === row.missing) {
        delete item.checkedGrams;
      } else {
        item.checkedGrams = row.missing;
      }
      this.saveTools(shopping, this.quickMeals);
      return;
    }
    var key = this.shoppingKey + row.checkKey;
    if (this.checks[key]) {
      delete this.checks[key];
    } else {
      this.checks[key] = true;
    }
    this.saveKitchenList("checks");
  }

  /* 可并行准备的菜按开始时间排序 */
  function schedule() {
    var draft = this.planPreview;
    if (!draft.plan) {
      return [];
    }
    return buildParallelSchedule(draft.selected, this.dinnerTime, this.planOptions.pots === 1, draft.plan);
  }

  /* 从菜单开做时采用该菜保存的人数 */
  function cookMeal(meal) {
    if (!meal.recipe || hasAvoidedIngredient(meal.recipe, this.userTasteProfile.avoidIngredientIds)) {
      vant.showToast("请先检查菜单里的菜谱和忌口");
      return;
    }
    var reminder = this.mealReminder(meal);
    if (reminder) {
      this.removeTimer(reminder);
    }
    this.kitchenOpen = false;
    this.handleOpenRecipe(meal.recipeId, meal.date);
    this.currentStepIndex = 0;
    this.currentServings = meal.servings;
  }

  return {
    data: kitchenState,
    computed: {
      stockIndex: computeStockIndex,
      ingredientSuggestions: ingredientSuggestions,
      weekDates: weekDates,
      weekMeals: weekMeals,
      dayMeals: dayMeals,
      missingMealCount: missingMealCount,
      shoppingRows: shoppingRows,
      shoppingKey: shoppingKey,
      schedule: schedule
    },
    methods: {
      saveKitchenList: saveKitchenList,
      selectFood: selectFood,
      selectDay: selectDay,
      toggleShoppingScope: toggleShoppingScope,
      clearStockSearch: clearStockSearch,
      openKitchen: openKitchen,
      saveStock: saveStock,
      editStock: editStock,
      removeStock: removeStock,
      searchStock: searchStock,
      addMeal: addMeal,
      fillWeek: fillWeek,
      changeMeal: changeMeal,
      purchaseChecked: purchaseChecked,
      togglePurchase: togglePurchase,
      cookMeal: cookMeal
    }
  };
}
