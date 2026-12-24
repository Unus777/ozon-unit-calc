/* ==========================================================================
   cashbook.js — Модуль «Отчётность и Сейф» (5 точек × 12 месяцев)
   • Текущий месяц и год определяются автоматически из системной даты
   • Полная изоляция Live и Демо: в Live-режиме демо-данные никогда не подгружаются
   • Точное форматирование денег без потери копеек
   ========================================================================== */
(function () {
  const MONTHS = [
    "Январь", "Февраль", "Март", "Апрель", "Май", "Июнь",
    "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"
  ];

  const SHOWROOM_INCOME_CATS = [
    "Продажа", "Доставка (оплата клиента)", "Поступление из Твери",
    "Прочий приход", "Электронные → сейф", "Доставка"
  ];
  const SHOWROOM_EXPENSE_CATS = [
    "Зарплата / аванс", "Логистика и доставка", "Хозрасходы и материалы",
    "Инкассация (Алиса)", "Выдача переводов (Алиса)", "Перевод на расчётный счёт",
    "Аренда и связь", "Прочий расход", "Возврат / корректировка", "Сейф → электронные"
  ];
  const OFFICE_INCOME_CATS = [
    "Инкассация от точек", "Поступление с расчётного счёта", "Опт / Дилеры", "Прочий приход"
  ];
  const OFFICE_EXPENSE_CATS = [
    "Зарплата", "Закупка товара / логистика", "Аренда и офис", "Маркетинг / Авито / Ozon",
    "Хозрасходы", "Прочий расход"
  ];
  const PAY_METHODS = ["нал", "перевод", "эквайринг", "По счету", "на счёт", "оплата с счета"];
  const ELECTRONIC_METHODS = new Set(["эквайринг", "По счету", "на счёт", "оплата с счета"]);

  function roundMoney(v) {
    return Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;
  }

  function fmtMoney(v) {
    if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
    const num = roundMoney(v);
    const hasKopeks = Math.abs(num - Math.trunc(num)) > 0.0001;
    return num.toLocaleString("ru-RU", {
      minimumFractionDigits: hasKopeks ? 2 : 0,
      maximumFractionDigits: 2
    }) + " ₽";
  }

  function createDemoBranches(){return []} function createDemoEntries(){return []}
  const now = new Date();
  const Cashbook = {
    year: now.getFullYear(),
    month: now.getMonth() + 1, // 1..12 — автоматически текущий месяц
    selectedBranch: "all",
    branches: [],
    entries: [],

    resetToCurrentDate() {
      const d = new Date();
      this.year = d.getFullYear();
      this.month = d.getMonth() + 1;
    },

    resetEmpty() {
      this.resetToCurrentDate();
      this.selectedBranch = "all";
      this.branches = [];
      this.entries = [];
    },

    loadDemo() {
      this.resetToCurrentDate();
      this.selectedBranch = "all";
      this.branches = createDemoBranches();
      this.entries = createDemoEntries(this.year, this.month);
    },

    computeBranch(branchCode, year = this.year, month = this.month) {
      const b = this.branches.find(x => x.code === branchCode);
      if (!b) return null;

      let openingSafe = roundMoney(b.openingSafe);
      let openingElec = roundMoney(b.openingElec);
      const rows = this.entries
        .filter(e => e.branch === branchCode && e.year === year && e.month === month)
        .sort((a, c) => String(a.date || "").localeCompare(String(c.date || "")) || String(a.id || "").localeCompare(String(c.id || "")));

      let runningSafe = openingSafe;
      let runningElec = openingElec;
      let elecDeltaTotal = 0;
      let revenue = 0;
      let m2Net = 0;
      let expensesTotal = 0;
      let inkass = 0;
      let errCount = 0;

      const computedRows = rows.map(r => {
        const inc = roundMoney(r.income);
        const exp = roundMoney(r.expense);
        let elecDelta = 0;
        let safeDelta = 0;

        if (b.kind === "office") {
          safeDelta = roundMoney(inc - exp);
          elecDelta = ELECTRONIC_METHODS.has(r.payMethod) ? roundMoney(inc - exp) : 0;
        } else {
          if (r.cat === "Электронные → сейф") {
            elecDelta = -inc;
            safeDelta = inc;
          } else if (r.cat === "Сейф → электронные") {
            elecDelta = exp;
            safeDelta = -exp;
          } else {
            const isElecMethod = ELECTRONIC_METHODS.has(r.payMethod) || (r.payMethod === "перевод" && b.transfersElectronic);
            if (isElecMethod) {
              elecDelta = roundMoney(inc - exp);
              safeDelta = 0;
            } else {
              elecDelta = 0;
              safeDelta = roundMoney(inc - exp);
            }
          }
        }

        runningSafe = roundMoney(runningSafe + safeDelta);
        runningElec = roundMoney(runningElec + elecDelta);
        elecDeltaTotal = roundMoney(elecDeltaTotal + elecDelta);

        if (r.cat === "Продажа" && r.date) revenue = roundMoney(revenue + inc);
        if (r.op === "приход") m2Net += Number(r.m2 || 0);
        if (r.op === "расход") m2Net -= Number(r.m2 || 0);
        if (r.cat !== "Сейф → электронные") expensesTotal = roundMoney(expensesTotal + exp);
        if (r.cat === "Инкассация (Алиса)") inkass = roundMoney(inkass + exp);

        let rowErr = "";
        if (!r.date) rowErr = "нет даты";
        else if (!r.cat) rowErr = "нет категории";
        else if (!inc && !exp) rowErr = "нет суммы";
        else if (inc && exp) rowErr = "и приход и расход";
        else if (r.op === "приход" && exp) rowErr = "приход записан в расход";
        else if (r.op === "расход" && inc) rowErr = "расход записан в приход";
        else if (b.kind === "showroom" && r.cat === "Продажа" && !r.orderNo) rowErr = "нет № заказа";
        if (rowErr) errCount++;

        return { ...r, elecDelta, safeDelta, balanceAfter: runningSafe, elecAfter: runningElec, rowErr };
      });

      const closingSafe = runningSafe;
      const closingElec = roundMoney(openingElec + elecDeltaTotal);
      const avgPriceM2 = m2Net > 0 ? roundMoney(revenue / m2Net) : 0;

      return {
        branch: b, year, month,
        openingSafe, closingSafe,
        openingElec, closingElec, elecDeltaTotal,
        revenue, m2Net: Number(m2Net.toFixed(2)), avgPriceM2,
        expensesTotal, inkass, errCount,
        pendingFixes: computedRows.filter(x => x.fixRequested && !x.fixApproved).length,
        rows: computedRows
      };
    },

    computeAll(year = this.year, month = this.month) {
      const list = this.branches.map(b => this.computeBranch(b.code, year, month)).filter(Boolean);
      const totalSafe = roundMoney(list.reduce((s, x) => s + x.closingSafe, 0));
      const totalElec = roundMoney(list.reduce((s, x) => s + x.closingElec, 0));
      const totalRevenue = roundMoney(list.reduce((s, x) => s + x.revenue, 0));
      const totalM2 = Number(list.reduce((s, x) => s + x.m2Net, 0).toFixed(2));
      const totalInkass = roundMoney(list.reduce((s, x) => s + x.inkass, 0));
      const totalExpenses = roundMoney(list.reduce((s, x) => s + x.expensesTotal, 0));
      const pendingFixes = list.reduce((s, x) => s + x.pendingFixes, 0);
      return {
        list, totalSafe, totalElec, totalRevenue, totalM2,
        avgPriceM2: totalM2 > 0 ? roundMoney(totalRevenue / totalM2) : 0,
        totalInkass, totalExpenses, pendingFixes
      };
    },

    getPendingCorrections() {
      return this.entries.filter(e => e.fixRequested && !e.fixApproved).map(e => ({
        ...e,
        branchName: this.branches.find(b => b.code === e.branch)?.name || e.branch
      }));
    },

    exportCsv(branchCode, computedOverride = null) {
      const res = computedOverride || this.computeBranch(branchCode);
      if (!res) return;
      const head = ["Дата","№ заказа","Тип","Категория","Источник","Контрагент","Телефон","Комментарий","м²","Оплата","Приход","Расход","Электронные","Движение сейфа","Остаток сейфа","Ошибка"];
      const lines = [head.join(";")].concat(res.rows.map(r => [
        r.date, r.orderNo, r.op, r.cat, r.source, r.client, r.phone,
        (r.comment || "").replace(/;/g, ","), r.m2, r.payMethod,
        r.income, r.expense, r.elecDelta, r.safeDelta, r.balanceAfter, r.rowErr
      ].join(";")));
      const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `almaly-${branchCode}-${this.year}-${String(this.month).padStart(2, "0")}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
  };

  window.AlmalyCashbook = {
    Cashbook, MONTHS, SHOWROOM_INCOME_CATS, SHOWROOM_EXPENSE_CATS,
    OFFICE_INCOME_CATS, OFFICE_EXPENSE_CATS, PAY_METHODS,
    roundMoney, fmtMoney
  };
})();
