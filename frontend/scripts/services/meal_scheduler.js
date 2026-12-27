/* 烹饪计划只用相对秒。一个人共用一张忙碌表，锅和灶从下锅一直占到确认出锅 */
function planRows(plan) {
  var rows = [];
  for (var dish of plan.dishes) {
    for (var row of dish.rows) {
      rows.push(row);
    }
  }
  return rows.sort(comparePlanRows);
}

/* 同一时刻先显示正在运行的设备，再安排人能接着做的事 */
function comparePlanRows(a, b) {
  return a.at - b.at || Number(planPassive(b)) - Number(planPassive(a)) || a.id.localeCompare(b.id);
}

/* 只有小火炖煮和电饭煲运行时可以让出人手 */
function planPassive(row) {
  return row.kind === "simmer" || row.kind === "rice";
}

/* 用任务类型在一道菜里查找一个步骤 */
function planPart(dish, kind) {
  for (var row of dish.rows) {
    if (row.kind === kind) {
      return row;
    }
  }
  return null;
}

/* 从指定起点向后挪整个连续加热段，不允许把别的操作插进爆炒或收汁 */
function planFreeStart(busy, start, blocks) {
  var previous = -1;
  while (start !== previous) {
    previous = start;
    for (var block of blocks) {
      for (var slot of busy) {
        if (slot.at < start + block.offset + block.duration && slot.until > start + block.offset) {
          start = slot.until - block.offset;
        }
      }
    }
  }
  return start;
}

/* 从目标结束位置向前找空档，负值表示不能在开做前塞进这项任务 */
function planLateStart(busy, end, duration) {
  var previous = -1;
  while (end !== previous) {
    previous = end;
    for (var slot of busy) {
      if (slot.at < end && slot.until > end - duration) {
        end = slot.at;
      }
    }
  }
  return end - duration;
}

/* 仅复用同一口锅时添加洗锅依赖，第二口锅可以与第一口共用一个灶眼 */
function planRoute(dishes, pots, burners, riceFirst) {
  var route = { dishes: clonePlainData(dishes), burners: burners, pots: pots, riceFirst: riceFirst, revision: 0 };
  var previous = [];
  var index = 0;
  for (var dish of route.dishes) {
    for (var row of dish.rows) {
      row.dish = dish.id;
    }
    if (dish.cooker) {
      continue;
    }
    dish.pot = index % pots;
    dish.stove = dish.pot % burners;
    var last = previous[dish.pot];
    if (last) {
      var wash = {
        id: dish.id + "/wash", dish: dish.id, kind: "wash", label: "洗净锅，准备做下一道菜",
        duration: 120, needs: [planPart(last, "finish").id]
      };
      dish.rows.push(wash);
      var first = planPart(dish, "fire") || planPart(dish, "finish");
      first.needs.push(wash.id);
    }
    previous[dish.pot] = dish;
    index = index + 1;
  }
  return route;
}

/* 每次确认后只排未来。已开火的锅、已启动的电饭煲和手里正在做的步骤都不挪动 */
function placePlan(plan, now, held) {
  var busy = [];
  var pots = [now, now];
  var stoves = [now, now];
  var hot = [];
  var cooker = null;
  var end = now;

  /* 新的操作先在人手日历中占位，已完成的步骤沿用实际结束时间 */
  function book(row, at) {
    if (!row || row.done || row === held) {
      return;
    }
    row.at = at;
    row.until = at + row.duration;
    busy.push(row);
  }

  /* 备料和洗锅各自只占一段连续时间 */
  function fit(row, at) {
    if (!row || row.done) {
      return at;
    }
    if (row !== held) {
      book(row, planFreeStart(busy, at, [{ offset: 0, duration: row.duration }]));
    }
    return row.until;
  }

  /* 只向后移动尚未开始的人手操作，不跨过下游任务，不碰设备计时 */
  function postpone(row, limit) {
    if (!row || row.done || row === held || row.until >= limit) {
      return;
    }
    var position = busy.indexOf(row);
    if (position < 0) {
      return;
    }
    busy.splice(position, 1);
    var late = planLateStart(busy, limit, row.duration);
    if (row.kind === "prep" && late < limit - row.duration && late >= row.at + 60) {
      late = planLateStart(busy, late + row.duration - 60, row.duration);
    }
    book(row, Math.max(row.at, late));
  }

  if (held) {
    held.until = Math.max(now, held.until);
    busy.push(held);
  }
  for (var dish of plan.dishes) {
    if (dish.cooker) {
      cooker = dish;
    } else {
      hot.push(dish);
    }
  }
  var load = cooker && planPart(cooker, "load");
  var rice = cooker && planPart(cooker, "rice");
  if (load && plan.riceFirst && !load.done) {
    fit(load, now);
  }
  // 开火阶段的查看任务只从实际转小火时算起，不能用一次加时把原有检查往后推
  for (var dish of hot) {
    var simmer = planPart(dish, "simmer");
    if (simmer && simmer.running) {
      for (var row of dish.rows) {
        if (row.offset && !row.done) {
          fit(row, Math.max(now, simmer.at + row.offset));
        }
      }
    }
  }
  for (var dish of hot) {
    var finish = planPart(dish, "finish");
    if (finish.done) {
      continue;
    }
    var prep = planPart(dish, "prep");
    var wash = planPart(dish, "wash");
    var fire = planPart(dish, "fire");
    var simmer = planPart(dish, "simmer");
    var prepared = fit(prep, now);
    var clean = fit(wash, pots[dish.pot]);
    var ready = Math.max(prepared, clean, stoves[dish.stove]);
    if (fire && !fire.done) {
      var blocks = [];
      if (fire !== held) {
        blocks.push({ offset: 0, duration: fire.duration });
      } else {
        ready = fire.until;
      }
      var lead = fire.duration;
      if (fire === held) {
        lead = 0;
      }
      for (var row of dish.rows) {
        if (row.offset) {
          blocks.push({ offset: lead + row.offset, duration: row.duration });
        }
      }
      blocks.push({ offset: lead + simmer.duration, duration: finish.duration });
      var at = planFreeStart(busy, ready, blocks);
      book(fire, at);
      simmer.at = at + lead;
      simmer.until = simmer.at + simmer.duration;
      for (var row of dish.rows) {
        if (row.offset) {
          book(row, simmer.at + row.offset);
        }
      }
      ready = simmer.until;
    } else if (simmer) {
      ready = Math.max(ready, simmer.until);
      for (var row of dish.rows) {
        if (row.offset && !row.done) {
          ready = Math.max(ready, row.until);
        }
      }
    }
    fit(finish, ready);
    pots[dish.pot] = finish.until;
    stoves[dish.stove] = finish.until;
    end = Math.max(end, finish.until);
  }
  if (rice && !load.done) {
    if (!plan.riceFirst && load !== held) {
      var target = end - rice.duration;
      var latest = planLateStart(busy, target, load.duration);
      if (cooker.tolerance) {
        var buffered = planLateStart(busy, target - 300, load.duration);
        if (buffered >= now) {
          latest = buffered;
        }
      }
      fit(load, Math.max(now, latest));
    }
    rice.at = load.until;
    rice.until = rice.at + rice.duration;
  }
  if (rice && !rice.done) {
    end = Math.max(end, rice.until);
  }
  // 从开饭时刻向前安排快炒。前一道菜必须在复用锅具、灶眼之前离火
  var stoveLimit = [end, end];
  var potLimit = [end, end];
  for (var index = hot.length - 1; index >= 0; index = index - 1) {
    var dish = hot[index];
    var finish = planPart(dish, "finish");
    if (finish.done) {
      continue;
    }
    var fire = planPart(dish, "fire");
    if (!fire) {
      postpone(finish, Math.min(stoveLimit[dish.stove], potLimit[dish.pot]));
    }
    var first = fire || finish;
    var wash = planPart(dish, "wash");
    // 若上一锅是快炒，洗锅也可随之推后。炖菜收汁后仍可立即洗锅
    if (wash && index >= plan.pots && !planPart(hot[index - plan.pots], "fire")) {
      postpone(wash, first.at);
    }
    postpone(planPart(dish, "prep"), first.at);
    stoveLimit[dish.stove] = first.at;
    potLimit[dish.pot] = first.at;
    if (wash) {
      potLimit[dish.pot] = wash.at;
    }
  }
  plan.total = end;
  plan.revision = plan.revision + 1;
  return plan;
}

/* 只对超过等待偏好的部分计分，同等用时下让容易凉的菜后出锅 */
function planScore(plan) {
  var cost = 0;
  var wait = 0;
  for (var dish of plan.dishes) {
    var last = planPart(dish, "finish") || planPart(dish, "rice");
    var seconds = plan.total - last.until;
    cost = cost + Math.max(0, seconds - dish.tolerance * 60) * dish.weight;
    wait = wait + seconds * dish.weight;
  }
  return [plan.total, cost, wait];
}

/* 先比较整餐用时，再比较超时成本和加权等待 */
function betterPlan(score, best) {
  for (var index = 0; index < score.length; index = index + 1) {
    if (score[index] !== best[index]) {
      return score[index] < best[index];
    }
  }
  return false;
}

/* 至多六种热菜次序，各试一次先煮饭和见缝插入，避免长时间占用手机主线程 */
function buildCookingPlan(meals, pots, burners) {
  var hot = [];
  var cooker = [];
  var best = null;
  var score = null;
  if (![1, 2].includes(pots) || ![1, 2].includes(burners)) {
    throw new Error("请选择锅和灶眼数量");
  }
  for (var meal of meals) {
    if (meal.done) {
      continue;
    }
    var dish = planDish(meal, hot.length + cooker.length);
    if (dish.cooker) {
      cooker.push(dish);
    } else {
      hot.push(dish);
    }
  }
  if (hot.length > 3 || cooker.length > 1) {
    throw new Error("一次最多选三道菜和一份电饭煲主食");
  }
  if (!hot.length && !cooker.length) {
    return null;
  }
  search([], hot);
  return best;

  /* 每轮复制候选次序，不改写菜单本身 */
  function search(order, rest) {
    if (rest.length) {
      for (var i = 0; i < rest.length; i = i + 1) {
        var left = rest.slice();
        var item = left.splice(i, 1);
        search(order.concat(item), left);
      }
      return;
    }
    for (var early of [false, true]) {
      var trial = planRoute(order.concat(cooker), pots, burners, early);
      placePlan(trial, 0, null);
      var value = planScore(trial);
      if (!best || betterPlan(value, score)) {
        best = trial;
        score = value;
      }
      if (!cooker.length) {
        break;
      }
    }
  }
}
