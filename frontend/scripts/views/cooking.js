/* 组装烹饪详情、教程和备料的 Vue 配置，供主页面组合使用 */
function createCookingView() {
  var seasoningNames = /盐|油|生抽|老抽|糖|醋|胡椒|花椒|酱|辣椒|料酒|黄酒|香叶|八角|桂皮|五香粉|鸡精|鸡粉|味精|葱|姜|蒜|香菜|淀粉|豉油|鱼露|剁椒|泡红椒|泡野山椒|小米椒|芝麻|豆豉|鲍鱼汁|香草精|肉桂粉|蜂蜜|桂花|味噌|孜然|泡椒|辣油|花生碎|欧芹碎|柠檬汁|青柠汁|豆瓣/;
  // 食材名里带有油、葱等字样，也可能是整份主菜
  var mainNames = /牛油果|油麦菜|洋葱|油菜|菜籽苗|香菇|红葱头|油豆腐|豆豉鲮鱼|蒜苗|蒜黄|蒜苔/;
  // 番茄下锅和出汁在同一步，用锅中状态分开提示
  var tomatoCues = {
    "打蛋时先放盐": { salt: "打蛋时" },
    "番茄出汁时再放盐": { cooking_oil: "倒蛋液前", salt: "刚冒红汁时" },
    "打蛋先放盐": { salt: "打蛋时" },
    "先给蛋液加盐": { salt: "打蛋时" },
    "热油炒蛋": { cooking_oil: "倒蛋液前" },
    "先炒鸡蛋": { cooking_oil: "倒蛋液前" },
    "番茄出汁加盐糖": { cooking_oil: "下番茄前", salt: "刚冒红汁时", sugar: "刚冒红汁时" },
    "番茄出汁再加盐": { cooking_oil: "下番茄前", salt: "番茄出汁时" },
    "关火撒葱花": { scallion: "关火后" }
  };
  var tomatoNames = /^(?:鲜汁|快手|6阶)?(?:西红柿|番茄)炒(?:鸡)?蛋$/;
  var quickTomatoId = "xcf_6beab662dd9ea301";
  var foodPictures = {
    tomato: "assets/icons/tomato.svg",
    egg: "assets/icons/egg.svg",
    salt: "assets/icons/salt.svg",
    scallion: "assets/icons/scallion.svg",
    cooking_oil: "assets/icons/oil.svg",
    sugar: "assets/icons/sugar.svg",
    ginger: "assets/icons/ginger.svg",
    garlic: "assets/icons/garlic.svg",
    broccoli: "assets/icons/broccoli.svg",
    sea_bass: "assets/icons/fish.svg",
    shrimp: "assets/icons/shrimp.svg",
    prawn: "assets/icons/shrimp.svg"
  };

  /* 初次打开时创建烹饪详情、教程和备料的页面状态 */
  function createCookingState() {
    return {
      currentStepIndex: 0,
      foodPictures: foodPictures,
      dishNotes: readStoredJson(KITCHEN_KEYS.notes) || {},
      editingNote: false,
      draftNote: "",
      noteLimit: RECIPE_NOTE_LIMIT,
      prepCheckedMap: {},
      guideVideoOpen: false,
      showUtensilPopup: false,
      selectedUtensilItem: null
    };
  }

  /*
   * 计算当前正在烹饪或自评的菜谱对象
   */
  function computeActiveRecipe() {
    return this.dishIndex[this.activeRecipeId];
  }

  /* 显示第三方成品参考图的原作者和授权信息 */
  function activeCredit() {
    if (!this.activeRecipe) {
      return null;
    }
    var credit = PHOTO_CREDITS[this.activeRecipe.name];
    if (credit && credit.url === resolveRecipeDisplayImage(this.activeRecipe)) {
      return credit;
    }
    return null;
  }

  /* 优先展示自己写的心得，其他菜谱保留空白的记录入口 */
  function cookingNote() {
    var note = this.dishNotes[this.activeRecipeId];
    if (note) {
      return note;
    }
    return "";
  }

  /* 打开编辑框后自动定位到文字末尾，便于续写 */
  function beginNote() {
    this.draftNote = this.cookingNote;
    this.editingNote = true;
    var page = this;
    this.$nextTick(focusNote);

    /* 等输入框出现在页面上以后再唤起手机键盘 */
    function focusNote() {
      if (page.$refs.noteField) {
        page.$refs.noteField.focus();
      }
    }
  }

  /* 空白内容表示删除本菜的笔记，保存失败时保留草稿 */
  function saveNote() {
    var notes = clonePlainData(this.dishNotes);
    var message = this.draftNote.trim();
    if (message) {
      notes[this.activeRecipeId] = message;
    } else {
      delete notes[this.activeRecipeId];
    }
    if (!saveExtraPart("notes", notes)) {
      vant.showToast("笔记没有保存，请检查手机存储空间");
      return;
    }
    this.dishNotes = notes;
    this.editingNote = false;
  }

  /* 取消编辑时不更改原有笔记 */
  function closeNote() {
    this.editingNote = false;
  }

  /* 统计已经勾选的食材，方便备菜时看还有多少没准备 */
  function preparedCount() {
    var count = 0;
    for (var index = 0; index < this.measuredIngredients.length; index = index + 1) {
      if (this.isPrepChecked(this.measuredIngredients[index].id)) {
        count = count + 1;
      }
    }
    return count;
  }

  /* 跳过长用料表，直接查看正在进行的步骤 */
  function jumpToDirections() {
    var directions = this.$refs.directions;
    if (directions) {
      directions.scrollIntoView({ block: "start" });
    }
  }

  /* 返回当前菜谱的参考素材，供烹饪页显示图片或视频入口 */
  function computeActiveRecipeGuide() {
    return findRecipeGuide(this.activeRecipe);
  }

  /* 返回参考视频的原站地址，方便播放器不可用时打开原视频 */
  function computeGuideVideoLink() {
    if (!this.activeRecipeGuide || !this.activeRecipeGuide.videoId) {
      return "";
    }
    return "https://www.bilibili.com/video/" + this.activeRecipeGuide.videoId + "/";
  }

  /* 用户展开视频后才返回播放器地址，避免页面打开时加载外部播放器 */
  function computeGuideVideoPlayer() {
    if (!this.guideVideoOpen || !this.guideVideoLink) {
      return "";
    }
    return "https://player.bilibili.com/player.html?bvid=" + this.activeRecipeGuide.videoId + "&page=1&autoplay=0";
  }

  /* 展开或收起当前菜谱的参考视频 */
  function methodToggleGuideVideo() {
    this.guideVideoOpen = !this.guideVideoOpen;
  }

  /*
   * 计算当前菜谱的口味契合度百分比
   */
  function computeActiveRecipeMatchScore() {
    if (!this.activeRecipe) {
      return null;
    }
    return computeTasteMatchScore(this.userTasteProfile, this.activeRecipe.tasteVector);
  }

  /*
   * 计算当前菜谱在当前人数下的成本估算
   */
  function computeActiveRecipeCost() {
    if (!this.activeRecipe) {
      return { estimatedYuan: null, hasPriceEstimate: false, averageDeltaPercent: 0 };
    }
    return estimateRecipeCost(this.activeRecipe, this.marketPrices, this.currentServings);
  }

  /*
   * 计算当前菜谱在当前人数下的营养素数据
   */
  function computeActiveNutrition() {
    return calculateRecipeNutrition(this.activeRecipe, this.currentServings);
  }

  /*
   * 计算当前菜谱在当前人数下的实物量具清单
   */
  function computeMeasuredIngredients() {
    if (!this.activeRecipe) {
      return [];
    }
    return getMeasuredRecipeIngredients(this.activeRecipe, this.currentServings);
  }

  /* 按实际人数换算投料克重，同一份结果供正文、调味顺序和量具使用 */
  function measureStep(recipe, step, servings) {
    var portions = [];
    if (!step || !step.addGrams) {
      return portions;
    }
    var base = recipe.baseServings || BASE_SERVINGS_DEFAULT;
    for (var id of Object.keys(step.addGrams)) {
      var item = findRecipeInList(recipe.ingredients, id);
      if (item) {
        var portion = { id: id, name: item.name, nameMarkdown: item.nameMarkdown, grams: step.addGrams[id] };
        portions.push(buildMeasuredIngredient(portion, servings, base));
      }
    }
    return portions;
  }

  /* 只替换标明投放量的文字，每个面团的大小、温度和时间保持原值 */
  function stepInstructions() {
    var step = this.activeStep;
    if (!step) {
      return "";
    }
    var text = step.action;
    var formatted = step.actionMarkdown || "";
    for (var portion of this.stepAdditions) {
      var original = portion.name + " " + step.addGrams[portion.id] + " 克";
      var scaled = portion.name + " " + portion.grams + " 克";
      text = text.replace(original, scaled);
      formatted = formatted.replace(original, scaled);
    }
    // 分量改变时始终以换算结果为准，不能把旧克重带进跟做页
    if (formatted && markdownText(formatted) === text) {
      return formatted;
    }
    return text;
  }

  /* 计划内直接展开当前段的做法，沿用该菜人数，不改变单菜跟做的计时和位置 */
  function planDirections(dish, row) {
    var recipe = this.dishIndex[dish.recipeId];
    var result = [];
    if (recipe && recipe.steps && row.to) {
      for (var step of recipe.steps.slice(row.from, row.to)) {
        var parts = measureStep(recipe, step, dish.servings);
        result.push(stepInstructions.call({ activeStep: step, stepAdditions: parts }));
      }
    }
    return result;
  }

  /* 从每一步的用量中找出调料，保留分次加入的先后次序 */
  function seasoningPlan() {
    var plan = [];
    var recipe = this.activeRecipe;
    if (!recipe || !recipe.steps) {
      return plan;
    }
    for (var index = 0; index < recipe.steps.length; index = index + 1) {
      var step = recipe.steps[index];
      var portions = measureStep(recipe, step, this.currentServings);
      var group = null;
      var cues = tomatoCues[step.title];
      for (var food of portions) {
        var seasoning = seasoningNames.test(food.name) && !mainNames.test(food.name);
        if (!step.sauce && !seasoning) {
          continue;
        }
        var title = step.sauce || step.title;
        if (cues && cues[food.id]) {
          title = cues[food.id];
        }
        if (!group || group.title !== title) {
          group = { index: index, title: title, foods: [] };
          plan.push(group);
        }
        group.foods.push(food);
      }
    }
    return plan;
  }

  /* 用到勺子时才在调味表下解释容量 */
  function hasSpoonMeasure() {
    for (var row of this.seasoningPlan) {
      for (var food of row.foods) {
        if (isSpoonMeasure(food)) {
          return true;
        }
      }
    }
    return false;
  }

  /* 当前步骤优先展示调味时机，普通配料可以在下方量具清单查看 */
  function currentSeasonings() {
    var rows = [];
    for (var row of this.seasoningPlan) {
      if (row.index === this.currentStepIndex) {
        rows.push(row);
      }
    }
    return rows;
  }

  /* 从调味顺序跳到对应步骤，保留已经启动的计时 */
  function openSeasoningStep(index) {
    this.handleJumpToStep(index);
    this.$nextTick(this.jumpToDirections);
  }

  /* 同名视频和旧版私房菜可以直接查看带分步调味的版本 */
  function tomatoGuideId() {
    if (!this.activeRecipe || !tomatoNames.test(recipeBaseTitle(this.activeRecipe.name)) || this.seasoningPlan.length) {
      return "";
    }
    for (var id of ["tomato_egg", quickTomatoId]) {
      var guide = this.dishIndex[id];
      if (guide && guide.steps.length && guide.steps[0].addGrams && id !== this.activeRecipeId) {
        return id;
      }
    }
    return "";
  }

  /* 按用餐人数换算本步实际加入量，与下方整道菜合计区分 */
  function stepAdditions() {
    return measureStep(this.activeRecipe, this.activeStep, this.currentServings);
  }

  /*
   * 计算当前烹饪步骤对象
   */
  function computeActiveStep() {
    if (!this.activeRecipe || this.activeRecipe.steps.length === 0) {
      return null;
    }
    var safeIndex = this.currentStepIndex;
    if (safeIndex < 0 || safeIndex >= this.activeRecipe.steps.length) {
      safeIndex = 0;
    }
    return this.activeRecipe.steps[safeIndex];
  }

  /*
   * 打开指定菜谱并切换至分步烹饪/菜谱详情页
   * 参数 recipeId 为菜谱编号
   */
  function methodOpenRecipe(recipeId, menuDate) {
    var found = this.dishIndex[recipeId];
    if (!found) {
      return;
    }
    this.cookingDate = menuDate || "";
    if (this.activeRecipeId !== found.id) {
      this.activeRecipeId = found.id;
      this.currentStepIndex = 0;
      this.currentServings = this.accountState.defaultServings;
      this.prepCheckedMap = {};
    }
    this.activeTab = "cook";
  }

  /*
   * 将当前选择人数保存为家庭默认做菜人数
   */
  function methodSaveDefaultServings() {
    var next = clonePlainData(this.accountState);
    next.defaultServings = this.currentServings;
    if (!saveUserAccountState(next)) {
      vant.showToast("默认人数未保存，请检查可用空间");
      return;
    }
    this.accountState = next;
    vant.showToast("已设为默认 " + this.currentServings + " 人份");
  }

  /*
   * 渲染单项食材的手绘实物量具 SVG
   * 参数 measuredItem 为换算后的食材对象
   * 返回 SVG 字符串
   */
  function methodGetUtensilSvg(measuredItem) {
    return renderUtensilIllustration(measuredItem.utensilType, measuredItem.fillRatio);
  }

  /*
   * 打开实物量具放大参照弹层
   * 参数 measuredItem 为换算后的食材对象
   */
  function methodOpenUtensilPopup(measuredItem) {
    this.selectedUtensilItem = measuredItem;
    this.showUtensilPopup = true;
  }

  /*
   * 关闭实物量具放大参照弹层
   */
  function methodCloseUtensilPopup() {
    this.showUtensilPopup = false;
  }

  /*
   * 查询当前菜谱某食材的备料勾选态
   * 参数 ingredientId 为食材编号
   * 返回布尔值
   */
  function methodIsPrepChecked(ingredientId) {
    if (!this.activeRecipe) {
      return false;
    }
    var key = this.activeRecipe.id + "::" + ingredientId;
    return Boolean(this.prepCheckedMap[key]);
  }

  /*
   * 切换某项食材的备料勾选状态
   * 参数 ingredientId 为食材编号
   */
  function methodTogglePrepChecked(ingredientId) {
    if (!this.activeRecipe) {
      return;
    }
    var key = this.activeRecipe.id + "::" + ingredientId;
    this.prepCheckedMap[key] = !this.prepCheckedMap[key];
  }

  /* 切换步骤时把专注模式滚回顶部，避免新步骤的第一句话被略过 */
  function showStepStart() {
    if (!this.focusCooking) {
      return;
    }
    this.$nextTick(moveToTop);

    /* 专注模式使用自己的滚动区域，不改变底层菜谱的位置 */
    function moveToTop() {
      var screen = document.querySelector(".focus-screen");
      if (screen) {
        screen.scrollTop = 0;
      }
    }
  }

  /* 切换菜谱或离开烹饪页时停止播放旧教程 */
  function closeGuideVideo() {
    this.guideVideoOpen = false;
    this.editingNote = false;
  }

  /* 视频菜谱没有列出厨具时显示通用提示 */
  function computeRecipeTools() {
    if (!this.activeRecipe || !this.activeRecipe.tools || this.activeRecipe.tools.length === 0) {
      return "常规家常厨具";
    }
    return this.activeRecipe.tools.join("、");
  }

  return {
    data: createCookingState,
    watch: {
      activeTab: closeGuideVideo,
      currentStepIndex: showStepStart,
      focusCooking: showStepStart,
      activeRecipeId: closeGuideVideo
    },
    computed: {
      activeRecipe: computeActiveRecipe,
      cookingNote: cookingNote,
      preparedCount: preparedCount,
      activeCredit: activeCredit,
      activeRecipeGuide: computeActiveRecipeGuide,
      guideVideoLink: computeGuideVideoLink,
      guideVideoPlayer: computeGuideVideoPlayer,
      activeRecipeMatchScore: computeActiveRecipeMatchScore,
      activeRecipeCost: computeActiveRecipeCost,
      activeNutrition: computeActiveNutrition,
      measuredIngredients: computeMeasuredIngredients,
      activeStep: computeActiveStep,
      stepAdditions: stepAdditions,
      stepInstructions: stepInstructions,
      seasoningPlan: seasoningPlan,
      currentSeasonings: currentSeasonings,
      tomatoGuideId: tomatoGuideId,
      hasSpoonMeasure: hasSpoonMeasure,
      recipeTools: computeRecipeTools
    },
    methods: {
      handleOpenRecipe: methodOpenRecipe,
      planDirections: planDirections,
      beginNote: beginNote,
      saveNote: saveNote,
      closeNote: closeNote,
      jumpToDirections: jumpToDirections,
      openSeasoningStep: openSeasoningStep,
      handleToggleGuideVideo: methodToggleGuideVideo,
      handleSaveDefaultServings: methodSaveDefaultServings,
      getUtensilSvg: methodGetUtensilSvg,
      handleOpenUtensilPopup: methodOpenUtensilPopup,
      handleCloseUtensilPopup: methodCloseUtensilPopup,
      isPrepChecked: methodIsPrepChecked,
      handleTogglePrepChecked: methodTogglePrepChecked
    }
  };
}
