/* 时间以分钟标注。备料的末尾步数和炖煮的步骤下标对应内置配方，改过的配方按整道菜安排 */
var PLAN_STIR_FRIES = {
  tomato_egg: { minutes: 10, prep: 4, cut: 1, first: "打蛋先放盐", label: "切番茄、切葱，打散鸡蛋" },
  garlic_broccoli: { minutes: 12, prep: 4, cut: 1, first: "分朵洗净拍蒜" },
  spicy_pork: { minutes: 14, prep: 6, cut: 1, first: "切丝上浆锁水" },
  howtocook_cf8cf91d51ff6fae: { minutes: 12, prep: 6, cut: 2, first: "手撕菜叶" },
  howtocook_adad77ab51fa2d94: { minutes: 8, prep: 3, cut: 1, first: "调蛋液" },
  howtocook_35b2e221aa1e478b: { minutes: 12, prep: 6, cut: 2, first: "摘洗" },
  howtocook_322c053e9c0d5664: { minutes: 18, prep: 6, cut: 2, first: "处理青椒" },
  howtocook_4d2ca8f35f3b92a5: { minutes: 16, prep: 6, cut: 2, first: "切瓜片" }
};

var PLAN_BRAISES = {
  howtocook_ca670c5a113ea88e: {
    minutes: 75, prep: 10, simmer: 45, finish: 10, index: 2, checks: [15, 35],
    first: "煎出油", label: "五花肉切块擦干，备好葱姜蒜", fire: "煎肉、炒糖色，加水调味，烧开转小火"
  },
  howtocook_c57bcc7e9419062d: {
    minutes: 85, simmer: 55, finish: 5, index: 2, checks: [20, 40],
    first: "焯出浮沫", fire: "焯肉、煸香辣椒，调味加水，烧开转小火"
  },
  howtocook_39425dec38664a3b: {
    minutes: 65, simmer: 40, finish: 5, index: 3, checks: [15, 30],
    first: "焯排骨", fire: "排骨焯水，调汁煎香，加热水煮开转小火"
  },
  howtocook_18f5ac325209fad4: {
    minutes: 135, simmer: 90, finish: 8, index: 3, checks: [30, 60],
    first: "焯水", fire: "焯猪蹄、裹糖色，加香料和水，烧开转小火"
  },
  howtocook_34fadc2fa767931c: {
    minutes: 65, simmer: 35, finish: 10, index: 2, checks: [15],
    first: "焯排骨", fire: "焯排骨、炒糖色，调味加水，煮开转小火"
  }
};

/* 只有明确使用电饭煲的任务才允许在机器运行时安排别的事 */
function isRiceTask(meal) {
  return Boolean(meal.minutes && (meal.cooker || /^(煮饭|蒸饭|米饭|煮米饭|蒸米饭|白米饭|杂粮饭)$/.test(meal.name) && meal.minutes > 3));
}

/* 用原步骤标题说明每一段做什么，不把配方内的小计时再次加到总耗时 */
function planStepTitles(steps) {
  var names = [];
  for (var step of steps) {
    names.push(step.title);
  }
  return names.join("、");
}

/* 构造每道菜自己的依赖链。跨菜的洗锅和交接由排锅顺序决定 */
function planDish(meal, index) {
  var recipe = meal.recipe;
  var minutes = Number(recipe && recipe.cookMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > LOCAL_TOOLS.maxMinutes) {
    throw new Error("请给「" + meal.name + "」补填有效耗时");
  }
  var group = {
    recipeId: meal.recipeId, name: meal.name, servings: meal.servings, manual: Boolean(meal.minutes),
    id: "d" + index, mealIndex: index, tolerance: 3, weight: 3, rows: [], pot: 0, fallback: false
  };
  var steps = recipe.steps || [];

  /* 区间左闭右开，详情只读取本段对应的原菜谱步骤 */
  function add(kind, time, label, from, to) {
    var row = {
      id: group.id + "/" + kind, kind: kind, label: label, duration: Math.ceil(time * 60),
      from: from || 0, to: to || 0, needs: []
    };
    if (group.rows.length) {
      row.needs.push(group.rows[group.rows.length - 1].id);
    }
    group.rows.push(row);
    return row;
  }

  if (isRiceTask(meal)) {
    var hands = Number(meal.hands || 3);
    if (!Number.isInteger(hands) || hands < 1 || hands >= minutes) {
      throw new Error("请核对淘米和煮饭的用时");
    }
    group.cooker = true;
    group.tolerance = 0;
    group.weight = 1;
    if (meal.keepWarm) {
      group.tolerance = 15;
    }
    add("load", hands, "淘米加水，启动电饭煲");
    add("rice", minutes - hands, "电饭煲自动煮饭，跳转保温或煮好后确认");
    return group;
  }
  var fry = PLAN_STIR_FRIES[recipe.id];
  var stew = PLAN_BRAISES[recipe.id];
  var spec = fry || stew;
  if (!recipe.isCustom && spec && steps.length && steps[0].title === spec.first && minutes === spec.minutes) {
    if (fry && steps.length > fry.cut) {
      add("prep", fry.prep, fry.label || planStepTitles(steps.slice(0, fry.cut)), 0, fry.cut);
      add("finish", minutes - fry.prep, planStepTitles(steps.slice(fry.cut)), fry.cut, steps.length);
      return group;
    }
    if (stew && steps.length > stew.index + 1 && steps[stew.index].timerSeconds === stew.simmer * 60) {
      group.tolerance = 10;
      group.weight = 1;
      if (stew.prep) {
        add("prep", stew.prep, stew.label);
      }
      add("fire", minutes - (stew.prep || 0) - stew.simmer - stew.finish, stew.fire, 0, stew.index + 1);
      var simmer = add("simmer", stew.simmer, "小火炖煮，留在厨房照看");
      var finish = add("finish", stew.finish, planStepTitles(steps.slice(stew.index + 1)), stew.index + 1, steps.length);
      for (var offset of stew.checks) {
        var check = add("check" + offset, 1, "查看火力和汤汁，按菜谱补水");
        check.offset = offset * 60;
        check.needs = simmer.needs.slice();
        finish.needs.push(check.id);
      }
      return group;
    }
  }
  group.fallback = true;
  var instruction = planStepTitles(steps) || "按菜谱逐步做好，装盘出锅";
  if (meal.minutes) {
    instruction = "完成「" + meal.name + "」";
  }
  add("finish", minutes, instruction, 0, steps.length);
  return group;
}
