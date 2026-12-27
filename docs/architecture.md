# 饭事有谱系统架构

## 运行路径

手机端由 Capacitor 加载 frontend 下的 Vue 3 和 Vant 4。网页预览由 scripts/dev_server.py 提供本地文件和 API。Android 工程保留 com.zaowei.recipe 应用标识，已有用户的数据键名保持不变。

```mermaid
flowchart TD
    UI[今日、自创、菜价、烹饪、我的] --> Search[全库推荐和中文检索]
    UI --> Studio[自创一道]
    Studio --> Offline[离线试配]
    Studio --> Local[电脑本机 Qwen]
    Studio --> CloudRecipe[手机登录后调用云函数]
    CloudRecipe --> Quota[核对每日额度]
    Quota --> RecipeModel[DeepSeek 生成教程]
    Search --> Library[分批载入的本地菜谱]
    Search --> Stock[冰箱库存]
    UI --> Week[七天菜单]
    Week --> Shop[合并用量和抵扣库存]
    Stock --> Shop
    Week --> Schedule[倒推开做时刻]
    UI --> Timer[并行计时]
    Timer --> Notice[Android 本地通知]
    UI --> Photo[手机本机价签 OCR]
    Photo --> Confirm[用户确认个人报价]
    Confirm --> Search
    Report[石家庄、苏州和烟台零售价] --> Sync[导入脚本和菜价快照]
    Sync --> Search
    Search -. 用户点击 AI 帮选 .-> Backend[Python 服务]
    Backend --> Model[DeepSeek 候选选择]
```

## 首页和搜索

首页先读取用户保存在本机的菜谱，随后按顺序加载 54 道社区菜谱和 387 道扩展菜谱。手机进入搜索、编辑或菜单时优先加载，未操作时在首屏后延迟加载。完整的两份现代库最终都会读入内存。OCR 引擎只在实际使用时载入。

1. library.js 按编号去重，并建立编号索引。公用库中的检索文本由 search_intent.js 首次使用时生成并缓存。可编辑菜谱的文字始终取最新内容。
2. 个性化推荐默认开启。开启时，[推荐模块](../frontend/scripts/services/recipe_ranking.js)先按忌口和选定食材过滤，再根据口味、价格和厨艺与菜谱难度的匹配程度计算基础分，权重分别为 48%、34% 和 18%。库存覆盖、近期已做、信息完整度、图片和预算进一步影响排序。没有能比较的口味时，价格和难度按原比例分摊口味的权重，卡片隐藏口味百分比。
3. 内置菜谱和私房菜共用一个列表。「视频教程」只筛出附带视频的做法，视频不再单独占一条。分类、挑菜条件和个人清单可以叠加。推荐标记在筛选前确定，跳过待补做法、近期做过的菜和已知超出预算的菜。关闭个性化后，每组沿用目录顺序，保留忌口和主动筛选，隐藏推荐标记和口味分。
4. 输入食材、时间、预算等常用说法时，先显示本地提取的条件。按时间或预算筛选时，菜谱须有对应的时长或价格记录。正则在独立线程中执行。用户选择 AI 帮选时才发送当前需求及最多 16 条候选摘要，服务端只接受候选范围内的编号。详情编辑页的找相似菜谱沿用独立的离线回退逻辑。

## 评价和文本排版

「做过」按菜谱编号汇总下厨记录。点「完成出锅」或在详情里补记都会创建记录，补评价仍使用同一个记录编号。删除记录或同步其他设备的记录后，次数随之变化。旧版的喜好标记只为兼容旧备份保留，不参与计数和排序。

[喜好学习](../frontend/scripts/services/recipe_interests.js)从最近 30 道允许学习的菜中，每道只取最近一次记录。未打星时，相同主料和相同做法分别加 4 分和 3 分。打四星或五星时，主料加分提高到 8 分，做法加分提高到 6 分。一到三星不提供这两项加分。每项取最高值，重复下厨不会叠加。

内置菜谱以【版本名】区分相近做法，原名保留为搜索别名。私房菜撞名时，列表按菜系、来源和编号分配不同后缀。后缀只出现在展示副本中，编辑和同步使用原来的配方。

「初始推荐」沿用手动口味、预算、厨艺、饮食目标和冰箱库存，暂停喜好、近期记录和评价对排序的影响。切回「跟随喜好」时恢复原有学习结果，暂停期间做的菜不补记学习。推荐方式随口味同步，「做过」随下厨记录同步。

每次下厨单独保存星级、标签和心得。星级留空时不计为低分。启用「跟随喜好」后，新增评价会记录它对各维度的分值影响，编辑时先扣回这部分变化，再应用新评价。只改心得不会重复学习。旧记录缺少当时的调整量，无法精确还原此前对口味的影响。

[本地排版模块](../frontend/scripts/services/markdown.js)使用随应用分发的 [markdown-it](https://github.com/markdown-it/markdown-it) 15.0.3。预览和阅读使用同一解析器，原始 HTML 按文字处理，外链和图片只保留可读文字。菜名、食材、火候及步骤保留排版原稿，同时使用纯文字匹配食材、换算用量和选择动作。若更改份量后排版文本无法准确对齐克数，显示换算后的纯文字。

初次进入「今日」仍展示推荐结果。主动点「换一道」时，`home.js` 等两批菜谱都加载完成，再从去重后的完整菜谱库排除忌口、缺步骤和当前显示的菜，按相同概率抽取。抽取结果只记录菜谱编号，不修改列表的筛选状态。

## 问题反馈

反馈入口在「我的」右上角的设置菜单里。访客和登录用户都可以提交最多 2,000 字的正文。界面复用菜谱的 Markdown 渲染器，不加载外部图片。草稿只在当前会话保留，发送成功或切换账号后清空。重试同一条反馈时使用相同的随机回执。

[数据库迁移](../supabase/migrations/20261214153758_user_feedback.sql) 在部署时把已验证的登录账号绑定到收件名单。登录名只用于选择界面，数据库按账号编号检查读取和标记权限。提交记录只包含编号、回执、正文、时间和已读状态。反馈与厨房同步分开存储，不占单个账号的厨房额度。

收件箱每页 12 条。停在最新一页顶部时，每 45 秒检查一次，离开后暂停。展开一条反馈时才标为已读。全站每分钟最多接收 30 条、滚动 24 小时最多 500 条。用 `deno run --no-lock --node-modules-dir=none --allow-read scripts/verify_feedback.mjs` 在内存数据库中核对访客提交、普通账号隔离和管理员权限。

## 口味范围和推荐分

本地口味数据第 5 版在 ranges 中保存各行首末档的下标，包含两端和中间所有档位。首次读取旧版数据时，将每个分值换成最近的档位。新版记录直接读取已保存的选择。未选的行没有记录，整行都喜欢则保留完整范围。快捷搭配用 presetIds 保存，叠选时按行取最小和最大档位，四种搭配全选视为都喜欢。

taste_preferences.js 只比较用户限定且菜谱有数值的维度。例如选择微辣到重辣，辣度 50 到 100 同等匹配。超出范围时，先把菜谱数值限制在刻度两端，再计算到最近端点的差值，除以该维度的刻度跨度。将各项扣分比例取平均，用 1 减去平均值后转成百分比。自评只微调超出范围的扣分，保留手动选择的端点。雷达图逐档标点，仅在五项各选一档时连成多边形。

厨艺和饮食目标取自已保存的个人设置。新手更容易看到简单的菜，熟手和达人可以看到更多难度较高的做法。难度只影响顺序。近期做过的菜会往后排，冰箱里已有的主料越齐，推荐分越高。七天菜单沿用这个顺序，同时考虑预算和主料是否重复。

| 饮食目标 | 排序依据 |
| --- | --- |
| 均衡家常 | 看主料是否搭配了蔬菜菌菇、谷薯和蛋肉豆奶中的两类或以上 |
| 控卡减脂 | 优先比较每人份的估算热量。没有可靠数据时，清蒸、白灼等做法可获得少量加分 |
| 高蛋白增肌 | 比较每人份的蛋白质克数。资料不全时只参考鸡胸、鱼、豆腐等明确列出的主料 |
| 控糖清淡 | 按甜味配料用量降低优先级，同时参考清淡程度。这里比较的是配料重量，无法换算成实际糖含量 |
| 省钱实惠 | 比较当前人数下整道菜的估价占每日预算的比例，缺价的菜不参与这项比较 |

排序在设备上完成。账号、性别、年龄和所在城市不参与打分。基础同步与扩展同步的范围见[账号说明](accounts.md#扩展同步)。

## 分步用量和菜谱筛查

10 道招牌菜保存在 `frontend/data/recipes.js`，其余 441 道家用菜谱的配方放在 `scripts/data/`，其中 `beginner_guides.json` 收录 90 道家常菜，`regional_guides.json` 收录 30 道地方菜，`modern_guides.json` 收录 300 道新菜，`revised_guides.json` 收录补全的 21 道做法。`scripts/modern_catalog.py` 保留每日食光的来源编号和 MIT 许可，重新导入时按原编号替换，避免重复追加。

`scripts/beginner_guides.py` 读取正文里的【食材名 克数 克】标记，按出现顺序生成本步用量，合计得到整份备料。每步指定 clips 中的演示动作。修改后运行 `python -B scripts/refresh_guides.py` 可离线重建两层菜谱数据和[家用版做法手册](beginner_recipes.md)。

`python -B scripts/verify_recipe_review.py` 检查导入数据与家用版是否一致。`npm test` 核对 1、2、3、4、12 人份的正文和分次投放总量。例行检查还会遍历 540 种自创组合。运行 `npm run test:mobile` 检查调味行跳转、列对齐、食材筛选、试配与保存后的重新载入。

`recipe_picks.js` 提供菜系与调味汁名称，搜索框由 `search_intent.js` 识别食材和菜系。`recipe_studio.js` 从家用做法里提取 21 种碗汁，配合主料和配菜的独立处理步骤，生成标准草稿。口味和库存筛选在 `views/studio.js` 完成。修改和保存复用私房菜编辑器。

内置菜谱的 steps 中用 addGrams 记录每一步实际加入的两人份克数。普通做法和专注模式共用 stepAdditions，先按人数换算，再显示量具。只改克重时按原来的分次比例重新分配，改换原料或重写步骤后沿用用户填写的做法。升级时只替换内容校验值与上一版原始样例一致的本机记录。

导入和离线重建共用 `recipe_review.py`。只有编号能对应到家用配方的条目才能进入内置库。程序会重新检查食材、调味时机、各步克数、火候字段和计时总长，遇到缺项或重复编号就停止导出。文字和数值检查能发现漏项，但食物的实际熟度仍要结合锅具、厚度和烹饪状态判断。

## 动作示范

[动作匹配](../frontend/scripts/services/cooking_motion.js)先使用人工指定的片单，再查找步骤中明确出现的手法。切丁、切末、切段、勾芡、上浆和撇浮沫都有独立示范。短片循环演示动作，画面中的食材、数量和播放时长只供参考。选择用量和计时时，以当前步骤为准。

## 自创一道

选料参考了[乐活干饭的分类选择](https://github.com/txegoo/lehuo-eat/blob/HEAD/src/views/Home.vue)。[食材目录](../frontend/data/creation_foods.js)按家常做饭的习惯分成 11 类。冰箱里有余量的食材排在常用区前面。分类、搜索和手动输入都沿用当前账号的忌口规则。选料面板保留一份临时清单，确认后才更新创作页。

「AI 创作」至少选择 1 种食材，最多 10 种。菜系、口味各可选 0 至 3 项。都留空时由模型自由搭配，写了备注就按备注生成。多菜系按顺序生成，前一份草稿可先查看。停止等待会取消后续请求并忽略迟到的结果，已经提交的请求仍可能执行或计费。

- 网页将做菜要求传给同源的 `/api/v1/ai/create-recipe`。本地预览服务按需启动只监听回环地址的 llama.cpp，使用 Qwen3 1.7B Q8 模型，空闲三分钟后休眠。模型输出格式不合格时，网页可以再请求一次
- Android 登录后向 Supabase 发送所选食材、菜系、口味、忌口和备注。手机不自动重试付费请求

### 手机端云创作

[云函数](../supabase/functions/create-recipe/index.ts)通过 Supabase Auth 核实身份。它只将做菜要求和教程格式交给 DeepSeek。登录凭据和用户编号不会发给模型。手机在当前登录期间复用 5 分钟内条件相同的结果，切换账号后清空。

[配额函数](../supabase/migrations/20261213130124_recipe_admin_quota.sql)按北京时间零点重置。普通账号每天最多生成 5 道，最多请求模型 10 次。所有普通账号每天合计最多请求 100 次。同一账号一次只能生成一道，异常中断时预留名额在两分钟后释放。模型失败或教程检查未通过时只计尝试次数。云端生成成功后，即使手机断网或停止等待也会计入成功次数。

创作管理员没有每日次数限制，也不占普通用户的共享名额。每次调用仍由项目方付费。项目维护者在 Supabase 控制台核对登录账号后，将该用户的 Auth UUID 加入 `ai_recipe_admins.account`。移出名单后，下一次申请即恢复普通额度。账号删除时自动移除授权，重新注册同名账号需要重新授权。此名单只影响创作次数。

用量表只存请求编号、账号编号、时间、成功标记和发起时是否免计次数，只有服务端可以读写。生成时清理昨天之前的记录。这些记录与厨房同步额度分开计算。

部署到新项目时，先依次执行[用量表脚本](../supabase/migrations/20261213122413_ai_recipe_quota.sql)和[管理员配额脚本](../supabase/migrations/20261213130124_recipe_admin_quota.sql)，再在 [Edge Function Secrets](https://supabase.com/docs/guides/functions/secrets) 设置 `DEEPSEEK_API_KEY`。密钥留空时停止生成。模型调用按项目方的 DeepSeek 账户计费。修改教程规则后，在仓库根目录重新构建并部署云函数。

```powershell
python -B scripts/build_cloud_tutorial.py
supabase functions deploy create-recipe --project-ref "你的项目编号"
```

用 `deno run --node-modules-dir=none --allow-read scripts/verify_recipe_quota.mjs` 在内存数据库中测试管理员和普通账号的次数限制。运行 `deno run --node-modules-dir=none --allow-env scripts/verify_cloud_creation.mjs` 可用模拟登录、配额和模型响应测试云函数，不消耗生成次数。

登录用户发送 `{"operation":"quota"}` 可以查询剩余次数，不调用模型。生成时请求体沿用电脑端的食材和口味字段，生成结果在 `recipe` 字段里。查询和生成都返回 `unlimited` 和 `remaining`。`unlimited` 为真时，手机显示「管理员 · 创作次数不限」。`remaining` 仅用于显示普通名额，旧版手机仍能读取这个数字。

### 从模型输出到分步教程

电脑和手机共用 [教程规则和完整示例](../frontend/data/creation_rules.js)。第 1 版采用两人份，每道菜给出菜名、总分钟数和 3 至 10 个步骤。每步包含标题、火候、示范动作、操作说明和计时秒数。备料无需计时就填 0。动作名对应应用内的短片。

例如打蛋时写「加【食盐 1 克】打散」，炒番茄时写「加【食盐 2 克】」。应用据此生成备料表中的 3 克食盐，并把两次用量分别交给对应步骤。人数变化时，配料跟着换算，计时保持不变。

[输入校验](../frontend/scripts/services/creation_input.js)会在生成前检查食材、忌口别名和辣度冲突。单食材和多食材请求使用不同的示例。[教程校验](../frontend/scripts/services/tutorial_schema.js)与[食材解析](../frontend/scripts/services/creation_recipe.js)检查选料、忌口、分次用量和计时。遇到缺料或时间冲突，本机模型可以根据错误原因重做一次。结构检查无法判断成品熟度，下厨时仍要看食材状态。

生成结束后，[导入模块](../frontend/scripts/services/tutorial_import.js)复用私房菜编辑器的校验，把合格的教程一次写入当前厨房。同名菜谱保留不同做法，配方相同则复用已有记录。保存失败可在预览里重新导入。多道菜同时生成、另有计时任务或已离开创作页时，应用不会自动跳转。

## 冰箱、菜单与采购

手写清单和临时排时按账号保存在本机，访客单独保存。手写食材不要求提前登记库存，和菜单缺口同名时取较大的采购量。没有克数的手写项可以勾选，补充克数后才能入库。临时安排可以只填名字和时间，也可以选菜谱。转入菜单时按日期和菜谱编号去重。

[当餐推荐](../frontend/scripts/services/kitchen_context.js)只调整当前日期的分数。已安排的菜优先，其他候选使用预留后的库存和预算。手写主料会影响候选分数，但不会当作现货。只有明确设置过未来的开饭时间才会比较剩余分钟数。关闭个性化后，仍能手动用冰箱、手写清单筛选。

库存按食材编号保存克重，手动录入时采用最新总量。推荐时按实际人数计算各项用量，再按现有克重占需求的比例给库存加分。自动规划只补空白日，先为已选的菜预留库存，再逐日选菜。规划使用库存副本，正式余量保持不变。

采购时按份数合并同类食材。单日清单先预留前几天的需求，如果当天要买的食材在之前也有缺口，会单列计入的克数。勾选和入库分开处理。缺口用来预填实购总重，确认后按实际重量累加库存。手写项未买足时保留余量。实购克数、包装规格和实付金额（分）随手写清单按账号在本机保存，保留最近 100 条，不覆盖个人报价。开启扩展同步时，冰箱和勾选在同一份账号缓存里提交。出锅后按日期和菜谱编号标记菜单，确认扣减才会改变库存。

**烹饪计划。** [页面](../frontend/scripts/views/cooking_plan.js)读取选中日期的待做菜和临时任务，展示整餐预计分钟数和操作顺序。按一人、最多三道菜和一份电饭煲主食估算。[步骤模板](../frontend/scripts/services/meal_task_templates.js)按内置菜谱编号标注了 5 道炖菜和 8 道快炒，烹饪段内的计时已包含在总用时里。未标注的菜保守地整段占用厨师、锅和灶，时长缺失可以补填。

[调度器](../frontend/scripts/services/meal_scheduler.js)枚举热菜次序和煮饭策略，按顺序轮用可用锅，复用前安排洗锅。在相对秒的半开区间内给单人操作、回锅检查和连续加热留位。候选先比较全程耗时，再比较超出等待偏好的成本和加权等待。快炒、炖菜、已确认保温的米饭分别按 3、10、15 分钟容忍度估算，权重分别为 3、1、1。数值是排程假设，尚未经过厨房测温验证。

[执行进度](../frontend/scripts/services/meal_progress.js)随账号保存在本机。从最后一道菜往前检查复用锅具和灶眼的时间，尽量推迟快炒，给看锅和洗锅保留空档。准时确认时沿用原排程。晚确认时先按原顺序把延误传到下一个空档，再和重排方案比较，优先选整餐耗时短、出锅等待代价低的方案。已启动的设备保留原计时，用户主动加时只延长所选设备。前台跟随灶台时钟检查当前提示，过期时等用户确认，暂停安排时设备继续计时。要复现示例，可在锅灶设置中确认有保温功能，再给徽式红烧肉、鲜汁番茄炒蛋添加一份米饭。模型默认淘米 3 分钟、机器运行 35 分钟，整餐约 83 分钟。试做时可按设备调整。

**定点提醒。** 开饭时间沿用设备上按日期保存的设置。锅灶数量、取消勾选的菜和补填耗时按本机账号及日期记录。预览和开做提醒使用同一份整餐排程。从目标时刻减去整餐耗时，再加上每道菜首个操作的偏移量。若第一步是洗锅，提醒包含洗锅用时。跨日按本地日历处理。仅在计划有效时生成提醒，选择超限或缺少时长时提示调整。菜单、锅灶或目标时间改变时，按同一算法核对并撤销不再匹配的开做提醒，不影响单菜计时。

## 导入时的数据清理

`scripts/recipe_quality.py` 将误入食材清单的厨具、分组标题和原始说明移回工具或备注字段。应用按两人份家用配方显示分步用量，来源链接供查阅原方。

## 编辑、离线使用和下厨记录

个人资料使用独立草稿。选择城市和调整家庭人数只修改草稿，点保存后才更新当前账号。菜谱编辑器在打开时记住初稿，系统返回键和关闭按钮都检查改动。恢复初始做法时只替换内置编号，保留其余记录。

断网时，应用通过本机已有的会话定位同一账号的厨房缓存。离线厨房可以保存本机改动，联网后先向登录服务核对账号，再启动原来的增量同步。遇到会话失效会切回访客。退出登录后仍保留各账号独立的厨房缓存。

下厨记录和口味画像一起保存。删除单条时扣回该条记录保存的口味变化，清空所有记录时还原学习分数，保留用户手动选择的口味范围和忌口。库存按称重时的食材状态匹配，识别旧名称时先在内存中换算编号。

## 菜价和营养

### 零售价格

运行 `npm run prices` 时，`scripts/sync_prices.py` 分别读取[石家庄市零售周报](https://www.sjz.gov.cn/columns/794a9172-e807-4fa3-8cc5-b4d321544b31/index.html)、[苏州农贸市场均价](https://fg.suzhou.gov.cn/szfgw/scdt/nav_list.shtml)和[烟台市居民消费品价格表](https://www.yantai.gov.cn/col/col43963/art/2026/art_5b03420e84954bc8bc1a4a254302e829.html)。前两地自动寻找新一期，烟台的栏目动态加载，更新时需核对采价日期并替换 `scripts/market_sources.py` 中的 `YANTAI_REPORT`。下载失败、报表缺项或单价异常时保留该市上期数据。

每张表保留城市、采价日期、原文链接和计价单位。食材行统一使用编号、名称、分类、每斤价格、周涨幅和原品名。1 斤按 500 克算，例如 400 克卖 5.75 元，换算后是 7.19 元/斤。拍价签按明确的乘号计算组合包装总重。多个价格分别保留计价单位，选定后才填入表单。买赠活动需要手动核对实付总价与同种食材总重。没有明确重量的瓶装、桶装、袋装商品不换算。苏州的涨幅只比较同一市场口径下相隔七天的同一品种，找不到上期记录就留空。

手机按自录价、本市、同省的顺序选价。缺项时依次从石家庄、苏州、烟台补齐，并标明实际来源。菜谱按投料克数乘以每斤价格再除以 500 估算整道菜的成本。每两人份不超过 30 克的常用调料，缺报价时每项暂估 0.35 元。主料、其他辅料缺价或用量不明时，详情列出缺项。有主料报价时可以查看已标价部分的小计，预算筛选和自动排菜都不会把它当成总价。清单只计算扣除库存后仍需购买且有报价的食材。

### 营养估算

成分表沿用[《中国食物成分表》第六版的整理数据](https://github.com/Sanotsu/china-food-composition-data)与原有配料值，另补充 [USDA FoodData Central 的 SR Legacy 数据](https://fdc.nal.usda.gov/download-datasets/)。每条记录按 100 克可食部表示，`foodCode` 保留原编号，`FDC:` 前缀表示 USDA 记录，`builtin` 表示项目内置参考值。下载 2018 年 4 月的 SR Legacy CSV 压缩包后，运行 `python -B scripts/sync_nutrition.py 压缩包路径` 即可核验并更新这部分记录。

每种食材的营养量等于每百克数值乘以配方克数再除以 100。先累加全菜，最后按人数平分。能量直接使用成分表的千卡值。供能比例参照[国家卫健委餐饮食品营养标识指南](https://www.nhc.gov.cn/cms-search/downFiles/36469b5d681c4f9d9523680c1990aaa5.pdf)，蛋白质、碳水、脂肪分别按每克 4、4、9 千卡计算。各来源的能量换算系数和碳水口径可能有差异，因此供能图只表示三者的相对占比，不能用图中的比例反推配方热量。[USDA 的说明](https://fdc.nal.usda.gov/Foundation_Foods_Documentation/)介绍了通用系数和食物专用系数的区别。生熟和干湿形态分别匹配，例如 100 克熟米饭约 130 千卡，100 克生大米约 346 千卡。

配方克重按可食部分处理，带骨、带壳的毛重、剩下的油和没喝完的汤都会让估算与实际摄入有差异。只有全部用料匹配时才把营养值用于推荐。配料缺失时，详情列出已知部分和未计入的食材。主料缺失时不显示数值。

## 计时与原生能力

Android 端通过 [LaunchScreen](../android/app/src/main/java/com/zaowei/recipe/LaunchScreen.java) 等待 WebView 的首帧绘制回调，最长等待 1.8 秒。原生主题、Capacitor 和网页首屏共用纸色背景。动画时长从浏览器首个绘制回调开始计。

每个计时器独立保存菜谱编号、步骤、截止时刻、剩余秒数和状态。刷新或回到前台后按本机时间校准。暂停时取消原生提醒，继续时重建结束时刻。应用只申请普通本地通知权限。受操作系统休眠及厂商省电策略影响，通知可能晚于设定的时间。

## 模型和资源

- 参考 [HowToCook-Web](https://github.com/BotonJ/HowToCook-Web) 的食材相似度应用场景。推荐排序结合口味匹配分和冰箱库存覆盖率。
- 复用 [Tesseract.js](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md) 和简体中文预训练识别文件。模型、工作线程和运行时放在 frontend/libs/ocr 中，价签照片在本机识别。
- [DeepSeek JSON 输出](https://api-docs.deepseek.com/guides/json_mode/)用于在线搜谱和手机自创。在线搜谱的密钥由服务端读取。ml_cluster 中的神经网络训练仍是将来的可选研究方向。
- 新增参考图来自 Wikimedia Commons，图片文件和逐图署名分别位于 frontend/assets/images/commons 和 frontend/data/photo_credits.js。详情页保留原图和许可链接。

调味顺序参考了 The Woks of Life 的[宫保鸡丁](https://thewoksoflife.com/kung-pao-chicken/)、[鱼香茄子](https://thewoksoflife.com/fish-fragrant-eggplant-yuxiang-qiezi/)和[麻婆豆腐](https://thewoksoflife.com/ma-po-tofu-real-deal/)。熟度提示参考 [FoodSafety.gov](https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures)。

## 配置在线搜谱

本地搜索无需密钥。Android 没有配置独立搜谱地址时，首页显示「本机帮选」，从符合筛选条件的菜里按菜名、主料和烹饪技法匹配。手机 AI 创作仍使用独立云函数。开启在线搜谱后，点「AI 帮选」或使用「找相似菜谱」时，服务端会把本次输入和候选菜谱摘要发给 DeepSeek，请它从中选一道。

如果预览服务正在运行，先按 Ctrl+C 停止。然后在 PowerShell 7 中设置密钥并重启服务。

```powershell
$env:DEEPSEEK_API_KEY = Read-Host '请输入 DeepSeek API Key' -MaskInput
python -B scripts/dev_server.py
```

Android 的在线搜谱还需在 [api_client.js](../frontend/scripts/services/api_client.js) 的 `androidBaseUrl` 填写手机能访问的 HTTPS 服务地址。在线搜谱与「自创」的云函数分开配置。

## Android 城市与权限

[城市定位插件](../android/app/src/main/java/com/zaowei/recipe/CityLocationPlugin.java)只申请大致位置。它先核对应用权限和系统位置服务，再查找五分钟内、误差半径不超过十公里的系统位置。找不到合适的记录时，插件同时尝试系统允许的网络、融合和卫星定位。先取得有效位置就取消其他请求，最长等十秒。网页端只用坐标匹配本机省市表，扩展同步只保存选定的省市和区划代码。

[提醒权限](../frontend/scripts/services/reminder_access.js)分别检查通知与准时提醒。Android 14 起，用联网条件安排后台任务需要在清单中声明 [ACCESS_NETWORK_STATE](https://developer.android.com/about/versions/14/behavior-changes-14)。应用还会向系统查询已登记的任务，确认后台更新确实开启。

## Android 更新通道

[版本查询](../android/app/src/main/java/com/zaowei/recipe/UpdateSource.java)先读东京项目公开桶 `dishpoise-updates` 的 `latest.json`。如果请求失败或格式有误，就读个人仓库的最新正式发布记录。手机只缓存上次成功检查的时间和版本摘要，缓存不能触发安装。

[下载模块](../android/app/src/main/java/com/zaowei/recipe/UpdateTransfer.java)优先从 GitHub 下载。连接失败、文件不完整或摘要不符时，应用会从公开桶重新下载一次。系统安装前还会核对应用包名、版本和签名。用户取消下载后，本次任务就结束。

[更新提醒](../android/app/src/main/java/com/zaowei/recipe/UpdateSchedule.java)将本机开关和系统任务分开管理。应用启动或回到前台时，只有用户已开启提醒、通知可用且系统任务缺失，才会重新登记。系统限制会单独显示。关闭启动检查也会取消后台提醒，再次开启启动检查后，后台提醒仍需手动开启。

## 维护与打包

[查询配置](../frontend/data/request_rules.js)集中维护列表分页、搜索长度和候选摘要。网页直接读取这些变量，Python 通过 [public_data.py](../backend/public_data.py) 读取相同的 JSON 内容。只在配置对象外写注释。首页的追加条数与接口的每页条数可以分别修改。

本机预览的默认地址在 [接口契约](../backend/api_contract.json) 的 `preview` 中。临时切换端口时，在启动前设置环境变量 `DISHPOISE_PORT`。改过服务端配置后重启预览服务。

运行 `npm run check:style` 检查自研源码。Python 通过语法树检查，JavaScript、TypeScript、Java 和 PowerShell 按常见语法和注释规则检查。第三方库、构建产物和独立集群研究目录不参与。功能测试仍从 `npm test` 和 `npm run test:mobile` 进入。

- 修改家用配方后，运行 `python -B scripts/refresh_guides.py`，一并更新应用里的菜谱和[家用菜谱手册](beginner_recipes.md)。
- 更新菜价用 `npm run prices`，生成桌面图标用 `npm run render:icon`。重绘动作短片需要 FFmpeg 和 libx264。只改了炒蛋和慢炖时，运行 `npm run render:motions -- egg simmer` 即可。
- 按改动规模确定版本号。修复问题、调整交互或增加轻量功能（如问题反馈、随机换菜）递增补丁版本（如 `1.24.0 → 1.24.1`）。涉及主要使用流程的中等规模更新才递增次版本。同步更新 [package.json](../package.json)、[package-lock.json](../package-lock.json)，并将 [Android 版本编号](../android/app/build.gradle) `versionCode` 加 1。

### 正式发布

日常提交和预览构建不会发布 APK。准备正式更新时，先同步版本号、安装编号、README 备用下载地址和[发布说明](android_release.md)，将代码推送到个人主仓库的 `main`，再在签名电脑上运行 `npm run android:publish`。脚本读取 `ANDROID_HOME` 或项目的 `android/local.properties`，还需要 JDK 21 和已登录的 GitHub CLI。

1. [发布脚本](../scripts/publish_android.py)核对主分支、版本号和发布凭据。打包后检查包名、签名、文件大小和前端资源。GitHub 草稿里的文件摘要与本机一致后才转为正式版。
2. [组织 Fork](https://github.com/DishPoise/DishPoise)随发布同步。如果组织分支有独立提交，脚本只检查它是否已包含本次发布，遇到合并冲突就停下。
3. [更新服务](../supabase/functions/android-publisher/index.ts)从个人主仓库下载最新正式包，校验后写入 `dishpoise-updates`。签名电脑从两个公开地址分别下载核对，再切换 `latest.json`。
4. 手机实际读取的清单与正式版一致后，清理旧的正式 APK、GitHub Release 及对应的远端标签。远端只留最新正式版。本机保留当前标签和已有的 `x.y.0` 标签，删除旧补丁标签和项目内饭事有谱的构建包，包括最新的 APK。分支、提交历史和其他应用不受影响。

正式版已经公开后，如果同步或校验中断，运行 `npm run android:finish` 继续。脚本会重新确认版本，避免旧任务清掉新包。预览构建、草稿、预发布和无关附件不参加远端清理。

### 发布凭据与测试

[签名电脑](../scripts/android_publisher.ps1)只保存当前 Windows 账号加密的随机口令。发布接口只接受固定操作和版本标签，不接受用户提供的下载地址或删除路径。更换签名电脑时，在新电脑运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/android_publisher.ps1 -Action init`，用输出的摘要替换函数中的 `publisherHash` 后重新部署。只对 `android-publisher` 关闭旧版 JWT 检查，保留函数自身的口令校验。不要把本机凭据文件提交到仓库。

`npm run test:publish` 用临时目录验证清理范围和失败保护。运行 `deno run --no-lock --node-modules-dir=none --allow-env=SUPABASE_URL,SUPABASE_SECRET_KEYS,SUPABASE_SERVICE_ROLE_KEY --allow-read=supabase/functions/android-publisher/index.ts scripts/verify_android_publisher.mjs` 可离线模拟发布接口请求。
