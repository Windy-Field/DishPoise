/* 用手机界面验证两菜一饭的开做、加时、暂停和重启恢复 */
const assert = require("node:assert/strict");

// 选定具体版本，避免同名菜的不同烹饪时间影响排程
async function selectDish(panel, name) {
  await panel.getByText("＋ 选菜").click();
  await panel.getByLabel("菜单选菜搜索").fill(name);
  const choice = panel.locator(".menu-option").filter({ hasText: name });
  await choice.click();
}

// 通过用户可见的操作启动计时，再读取同一餐的剩余时间
function simmerDeadline() {
  const app = document.querySelector("#app")._vnode.component.proxy;
  const plan = app.cookingSession;
  const timer = app.liveProgress.timers[0];
  return plan.startedAt + timer.until * 1000;
}

// 实际测试设备只有一个页面，刷新后从同一份本机数据恢复
async function verifyCookingPlanMobile(browser, serveLocal, loaded) {
  const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(9000);
  await page.route("**/*", serveLocal);
  await page.goto("http://localhost/index.html");
  await page.waitForFunction(loaded);
  const open = page.locator(".kitchen-tools").getByText("烹饪计划");
  await open.click();
  const panel = page.locator(".kitchen-panel").first();
  const plan = panel.locator(".cooking-plan");
  await selectDish(panel, "红烧肉【徽式版】");
  await selectDish(panel, "番茄炒蛋【鲜汁版】");
  await plan.getByText("＋ 煮米饭").click();
  await plan.getByText("全程约 83 分钟").waitFor();
  await plan.getByText("按开饭时间倒推 ›").click();
  await panel.getByLabel("开饭时间", { exact: true }).fill("19:00");
  const starts = panel.locator(".schedule-task strong");
  await panel.getByText("17:37", { exact: true }).waitFor();
  assert.deepEqual(await starts.allTextContents(), ["17:37", "18:22", "18:37"]);
  await panel.getByText("‹ 返回烹饪计划").click();
  await plan.getByText("17:37 开做 · 19:00 开饭 ›").waitFor();
  await plan.getByText(/18:22 · 米饭/).waitFor();
  const egg = plan.locator(".plan-choice").filter({ hasText: "番茄炒蛋" }).locator("input");
  await egg.uncheck();
  await plan.getByText("定点提醒", { exact: true }).click();
  assert.equal(await starts.count(), 2);
  await panel.getByText("‹ 返回烹饪计划").click();
  await egg.check();
  await plan.getByText("开始烹饪").click();
  await plan.getByText("完成这一步").click();
  await plan.getByText("已转小火，开始炖煮").click();
  const addTime = plan.getByText("再炖 10 分钟");
  await addTime.waitFor();
  const before = await page.evaluate(simmerDeadline);
  await addTime.click();
  const dialog = page.locator(".van-dialog:visible");
  await dialog.getByText("取消").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(simmerDeadline), before);
  await addTime.click();
  await dialog.getByText("确认调整").click();
  const expected = before + 10 * 60 * 1000;
  assert.equal(await page.evaluate(simmerDeadline), expected);
  await plan.getByText("暂停安排", { exact: true }).click();
  await plan.getByText("继续安排").waitFor();
  await page.reload();
  await page.waitForFunction(loaded);
  await open.click();
  await plan.getByText("继续安排").click();
  assert.equal(await page.evaluate(simmerDeadline), expected);
  await plan.getByText("结束计划").click();
  await dialog.getByText("结束计划", { exact: true }).click();
  await plan.getByText("开始烹饪").waitFor();
  await page.close();
}

module.exports = verifyCookingPlanMobile;
