/* 使用隔离的浏览器厨房，采购和出锅都在这份临时数据里验证 */
const assert = require("node:assert/strict");

/* 只在测试页将最后一步设为无需计时，避免等待实际烹饪时长 */
function finishPlannedDish() {
  const app = document.querySelector("#app")._vnode.component.proxy;
  app.currentStepIndex = app.activeRecipe.steps.length - 1;
  app.activeStep.timerSeconds = 0;
  app.handlePrimaryStepAction();
}

/* 直接读取已保存的内容，确认刷新后仍能恢复 */
function savedKitchenState() {
  return {
    stock: readStoredJson(KITCHEN_KEYS.stock),
    timers: readStoredJson(KITCHEN_KEYS.timers) || [],
    history: loadCookHistoryRecords()
  };
}

/* 手机在显示开屏时，页面底色和动画底色都应当是原生窗口的纸色 */
async function verifyLaunch(page) {
  await page.locator(".splash-curtain").waitFor();
  const colors = await page.evaluate(readColors);
  assert.deepEqual(colors, ["rgb(255, 254, 250)", "rgb(255, 254, 250)", "rgb(255, 254, 250)"]);
  await page.locator(".splash-curtain").click();
  await page.locator(".splash-curtain").waitFor({ state: "hidden" });

  /* 在第一次显示动画的页面上读取实际算出的颜色 */
  function readColors() {
    const curtain = document.querySelector(".splash-curtain");
    return [
      getComputedStyle(document.documentElement).backgroundColor,
      getComputedStyle(document.body).backgroundColor,
      getComputedStyle(curtain).backgroundColor
    ];
  }
}

/* 模拟手机返回键，确认临时选料不会改变冰箱里的克数 */
function closeIngredients() {
  const app = document.querySelector("#app")._vnode.component.proxy;
  app.handleDeviceBack();
}

/* 从库存反查、排进明天的菜单，并按更改后的人数核对采购缺口 */
async function chooseDinner(page, panel) {
  await page.getByText("我的冰箱", { exact: true }).click();
  await panel.getByPlaceholder("食材名称").fill("西红柿");
  await panel.getByLabel("库存总克数").fill("120");
  await panel.getByText("存入", { exact: true }).click();
  await panel.getByText("用冰箱食材自创").click();
  const picker = page.locator(".food-picker");
  await picker.waitFor();
  await picker.getByRole("button", { name: "我的冰箱", exact: true, pressed: true }).waitFor();
  await page.evaluate(closeIngredients);
  await page.locator(".van-tabbar-item").first().click();
  await page.locator(".kitchen-tools").getByText("我的冰箱").click();
  await panel.getByText("用库存排菜").click();
  await panel.locator(".week-dates button").nth(1).click();
  await panel.getByLabel("菜单选菜搜索").fill("鲜汁番茄炒蛋");
  await panel.locator(".menu-option").first().click();
  await panel.getByLabel("增加人数").click();
  await panel.getByText(/还缺.*种 ›/).click();
  const row = panel.locator(".purchase").first();
  assert.match(await row.innerText(), /330 克/);
  await panel.getByText("调整菜单").click();
  await panel.getByLabel("减少人数").click();
  await panel.getByText(/还缺.*种 ›/).click();
  assert.match(await row.innerText(), /180 克/);
  await row.locator("input").check();
  await panel.getByText(/放进冰箱/).click();
  await page.locator(".van-dialog").getByText("取消").click();
  assert.equal((await page.evaluate(savedKitchenState)).stock[0].grams, 120);
  await panel.getByText(/放进冰箱/).click();
  const dialog = page.locator(".van-dialog");
  const weight = dialog.getByLabel("实购总重（克）");
  assert.equal(await weight.inputValue(), "180");
  await weight.fill("500");
  await dialog.getByLabel("包装规格").fill("250g×2盒");
  await dialog.getByLabel("实付（元）").fill("6.00");
  await dialog.getByText("确认入库", { exact: true }).click();
  await panel.getByText(/放进冰箱/).waitFor({ state: "hidden" });
  assert.equal((await page.evaluate(savedKitchenState)).stock[0].grams, 620);
}

/* 提醒属于具体日期，开饭时间更改或提前开做时不应再响 */
async function checkDinnerClock(page, panel, loaded) {
  await panel.locator(".van-tab").last().click();
  const cooking = panel.locator(".cooking-plan");
  await cooking.getByText("全程约 10 分钟").waitFor();
  await cooking.getByText("切番茄、切葱，打散鸡蛋").waitFor();
  assert.doesNotMatch(await cooking.innerText(), /[0-9]{1,2}:[0-9]{2}/);
  assert.equal(await panel.locator('input[type="time"]').count(), 0);
  await cooking.getByText("定点提醒", { exact: true }).click();
  const input = panel.getByLabel("开饭时间", { exact: true });
  await input.fill("19:30");
  await panel.locator(".pot-switch .van-switch").first().click();
  const task = panel.locator(".schedule-task").first();
  await task.getByText("19:20").waitFor();
  await task.getByText("提醒", { exact: true }).click();
  assert.equal((await page.evaluate(savedKitchenState)).timers.length, 1);
  await input.fill("19:45");
  await task.getByText("19:35").waitFor();
  assert.equal((await page.evaluate(savedKitchenState)).timers.length, 0);
  await task.getByText("提醒", { exact: true }).click();
  await page.reload();
  await page.waitForFunction(loaded);
  await page.locator(".kitchen-tools").getByText("烹饪计划").click();
  await panel.locator(".week-dates button").nth(1).click();
  await panel.getByText("定点提醒", { exact: true }).click();
  await task.getByText("取消提醒").waitFor();
  assert.equal(await input.inputValue(), "19:45");
  assert.equal(await panel.locator(".pot-switch .van-switch").first().getAttribute("aria-checked"), "true");
  await task.getByText("开做 ›").click();
  assert.equal((await page.evaluate(savedKitchenState)).timers.length, 0);
}

/* 出锅时用量按实际人数扣除，排在明天的菜也能回到正确日期 */
async function checkPlannedCooking(page, panel) {
  await page.getByText("专注跟做", { exact: true }).click();
  await page.locator(".focus-body").waitFor();
  await page.evaluate(finishPlannedDish);
  await page.getByText("确认扣除", { exact: true }).click();
  const state = await page.evaluate(savedKitchenState);
  assert.equal(state.stock[0].grams, 320);
  assert.equal(state.history.length, 1);
  await page.getByLabel("关闭个人弹窗").click();
  await page.locator(".van-tabbar-item").first().click();
  await page.locator(".kitchen-tools").getByText("七天菜单").click();
  await panel.getByText(/已出锅/).waitFor();
  await panel.locator(".van-tab").last().click();
  assert.equal(await panel.locator(".schedule-task").count(), 0);
  await panel.locator(".van-tab").nth(2).click();
  assert.equal(await panel.locator(".purchase").count(), 0);
  await panel.getByText("最近入库（本机）").click();
  assert.match(await panel.locator(".receipt-history").innerText(), /500 克.*250g×2盒.*实付 ¥6\.00/);
}

/* 独立检查整条路径，避免和其他测试的菜单、账号、通知相互影响 */
async function verifyKitchenFlow(browser, serveLocal, loaded) {
  const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 360, height: 800 } });
  page.setDefaultTimeout(9000);
  await page.route("**/*", serveLocal);
  await page.goto("http://localhost/index.html", { waitUntil: "domcontentloaded" });
  await verifyLaunch(page);
  await page.waitForFunction(loaded);
  const panel = page.locator(".kitchen-panel").first();
  await chooseDinner(page, panel);
  await checkDinnerClock(page, panel, loaded);
  await checkPlannedCooking(page, panel);
  await page.close();
}

module.exports = verifyKitchenFlow;
