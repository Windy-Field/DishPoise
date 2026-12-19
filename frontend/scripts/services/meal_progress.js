/* 应用重启时检查本机快照，依赖必须完整且不能成环 */
function validCookingPlan(plan) {
  if (!plan || !Array.isArray(plan.dishes) || !plan.dishes.length || plan.dishes.length > 4 ||
      !Number.isFinite(plan.startedAt) || !Number.isFinite(plan.total) || !Number.isInteger(plan.revision) ||
      typeof plan.date !== "string" || ![1, 2].includes(plan.pots) || ![1, 2].includes(plan.burners)) {
    return false;
  }
  var pending = new Map();
  for (var dish of plan.dishes) {
    if (!dish || !Array.isArray(dish.rows) || !dish.rows.length || dish.rows.length > 10 ||
        typeof dish.recipeId !== "string" || typeof dish.name !== "string" ||
        dish.rows.some(invalidPlanRow) || !planPart(dish, "finish") && !planPart(dish, "rice")) {
      return false;
    }
    for (var row of dish.rows) {
      if (row.dish !== dish.id || pending.has(row.id)) {
        return false;
      }
      pending.set(row.id, row);
    }
  }
  var seen = new Set();
  while (pending.size) {
    var size = pending.size;
    for (var row of pending.values()) {
      if (row.needs.every(seen.has, seen)) {
        pending.delete(row.id);
        seen.add(row.id);
      }
    }
    if (pending.size === size) {
      return false;
    }
  }
  return true;
}

/* 拒绝损坏的时间或缺失的前置任务列表 */
function invalidPlanRow(row) {
  return !row || !Array.isArray(row.needs) || typeof row.id !== "string" || typeof row.kind !== "string" ||
    !Number.isFinite(row.at) || !Number.isFinite(row.until) || !Number.isFinite(row.duration) || row.duration <= 0;
}

/* 按稳定编号找到步骤所属菜品，避免切菜或调整顺序后串菜 */
function planOwner(plan, row) {
  for (var dish of plan.dishes) {
    if (dish.id === row.dish) {
      return dish;
    }
  }
  return null;
}

/* 到点只发出提示，后台任务必须明确确认才释放设备 */
function cookingProgress(plan, now) {
  var rows = planRows(plan);
  var done = new Set();
  var timers = [];
  var due = null;
  var next = null;
  var current = null;
  for (var row of rows) {
    if (row.done) {
      done.add(row.id);
    } else if (row.running) {
      timers.push(row);
      if (!due && row.until <= now) {
        due = row;
      }
    } else if (!planPassive(row) && !next) {
      next = row;
    }
  }
  if (next && next.at <= now && next.needs.every(done.has, done) && !plan.paused) {
    current = next;
  }
  return {
    current: current, next: next, due: due, timers: timers, rows: rows,
    count: done.size, complete: done.size === rows.length
  };
}

/* 所有操作先在副本中试排。过期的按钮、重复确认和越过前置步骤都不改变进度 */
function changeCookingPlan(source, id, now, extra) {
  var plan = clonePlainData(source);
  var state = cookingProgress(plan, now);
  var row = null;
  for (var item of state.rows) {
    if (item.id === id) {
      row = item;
    }
  }
  if (!row || row.done || !row.running && state.current !== row) {
    return null;
  }
  var dish = planOwner(plan, row);
  var held = state.current;
  if (extra) {
    if (!row.running || ![5, 10].includes(extra)) {
      return null;
    }
    row.until = Math.max(now, row.until) + extra * 60;
  } else {
    row.done = true;
    row.running = false;
    row.until = now;
    if (held === row) {
      held = null;
    }
    if (row.kind === "fire" || row.kind === "load") {
      var timer = planPart(dish, "simmer") || planPart(dish, "rice");
      timer.at = now;
      timer.until = now + timer.duration;
      timer.running = true;
    }
    if (row.kind === "simmer") {
      // 用户确认已炖好后，不再让过期的看锅提示挡住收汁
      for (var check of dish.rows) {
        if (check.offset && !check.done) {
          check.done = true;
          check.at = now;
          check.until = now;
          if (held === check) {
            held = null;
          }
        }
      }
    }
  }
  return placePlan(plan, now, held);
}
