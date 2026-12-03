
        const DB_NAME = 'zakatManagerDB';
        const DB_VERSION = 3;
        const STORES = {
            settings: 'settings',
            calculations: 'calculations',
            payments: 'payments',
            plans: 'plans'
        };
        let db;
        let yearlyChart = null;
        let paymentChart = null;
        const appState = {
            settings: {
                goldPrice: 0,
                silverPrice: 0,
                currencySymbol: 'PKR',
                zakatAnniversary: null,
                zakatAnniversaryIslamic: null,
                calculationMethod: 'value'
            },
            currentCalculationResult: null,
            isEditingPayment: null,
            activePlan: { year: null, totalAmount: 0 }
        };
        const CHARITIES_DATA = [
            { name: 'اخوت', description: 'بلا سود قرضوں کے ذریعے غربت کے خاتمے کے لیے کام کرنے والا ادارہ۔', website: 'https://akhuwat.org.pk/' },
            { name: 'ایدھی فاؤنڈیشن', description: 'پاکستان کا سب سے بڑا فلاحی ادارہ جو وسیع پیمانے پر سماجی خدمات فراہم کرتا ہے۔', website: 'https://edhi.org/' },
            { name: 'سیلانی ویلفیئر', description: 'مستحق افراد کو کھانا کھلانے، تعلیم اور صحت کی سہولیات فراہم کرنے میں سرگرم۔', website: 'https://www.saylaniwelfare.com/' },
            { name: 'شوکت خانم ہسپتال', description: 'کینسر کے مریضوں کا مفت علاج کرنے والا معروف ہسپتال۔', website: 'https://shaukatkhanum.org.pk/' }
        ];
        function openDB() {
            return new Promise((resolve, reject) => {
                const request = indexedDB.open(DB_NAME, DB_VERSION);
                request.onupgradeneeded = event => {
                    const dbInstance = event.target.result;
                    if (!dbInstance.objectStoreNames.contains(STORES.settings)) {
                        dbInstance.createObjectStore(STORES.settings, {
                            keyPath: 'id'
                        })
                    }
                    if (!dbInstance.objectStoreNames.contains(STORES.calculations)) {
                        dbInstance.createObjectStore(STORES.calculations, {
                            keyPath: 'year'
                        })
                    }
                    if (!dbInstance.objectStoreNames.contains(STORES.payments)) {
                        const paymentStore = dbInstance.createObjectStore(STORES.payments, {
                            keyPath: 'id',
                            autoIncrement: true
                        });
                        paymentStore.createIndex('year_idx', 'year', {
                            unique: false
                        })
                    }
                    if (!dbInstance.objectStoreNames.contains(STORES.plans)) {
                        dbInstance.createObjectStore(STORES.plans, { keyPath: 'year' });
                    }
                };
                request.onsuccess = event => {
                    db = event.target.result;
                    resolve(db)
                };
                request.onerror = event => {
                    console.error('Database error:', event.target.errorCode);
                    reject('Database error: ' + event.target.errorCode)
                }
            })
        }
        function getStore(storeName, mode) {
            if (!db) return Promise.reject("Database not initialized");
            const transaction = db.transaction(storeName, mode);
            return transaction.objectStore(storeName)
        }
        function dbRequest(request) {
            return new Promise((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error)
            })
        }
        async function saveData(storeName, data) {
            const store = getStore(storeName, 'readwrite');
            return dbRequest(store.put(data))
        }
        async function deleteData(storeName, key) {
            const store = getStore(storeName, 'readwrite');
            return dbRequest(store.delete(key))
        }
        async function fetchLivePrices() {
            try {
                const response = await fetch('prices-history.json');
                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`);
                }
                const pricesHistory = await response.json();
                if (pricesHistory && pricesHistory.length > 0) {
                    pricesHistory.sort((a, b) => new Date(b.date) - new Date(a.date));
                    const latestPrice = pricesHistory[0];
                    appState.settings.goldPrice = latestPrice.gold;
                    appState.settings.silverPrice = latestPrice.silver;
                    document.getElementById('gold-price').value = latestPrice.gold;
                    document.getElementById('silver-price').value = latestPrice.silver;
                    updatePriceInfoInCalculator();
                    showToast('تازہ ترین قیمتیں حاصل کر لی گئیں۔', 'success');
                }
            } catch (error) {
                console.error("Could not fetch live prices:", error);
                showToast('تازہ ترین قیمتیں حاصل کرنے میں ناکامی۔', 'error');
            }
        }
        async function loadSettings() {
            try {
                const store = getStore(STORES.settings, 'readonly');
                const settings = await dbRequest(store.get('current'));
                if (settings) {
                    appState.settings = settings
                }
                document.getElementById('gold-price').value = appState.settings.goldPrice || '';
                document.getElementById('silver-price').value = appState.settings.silverPrice || '';
                document.getElementById('currency-symbol').value = appState.settings.currencySymbol || 'PKR';
                document.getElementById('zakat-anniversary').value = appState.settings.zakatAnniversary || '';
                document.getElementById('calculation-method').value = appState.settings.calculationMethod || 'quantity';
            } catch (error) {
                console.error("Failed to load settings:", error)
            }
            updatePriceInfoInCalculator()
        }
        async function createInstallmentPlan() {
            const { year, totalAmount: zakatAmount } = appState.activePlan;
            const frequency = document.getElementById('plan-frequency').value;
            if (!zakatAmount || zakatAmount <= 0) {
                showToast('پلان بنانے کے لیے کوئی واجب الادا رقم نہیں۔', 'error');
                return;
            }
            const frequencies = { 'monthly': 12, 'quarterly': 4, 'half-yearly': 2 };
            const numInstallments = frequencies[frequency];
            const rawBaseAmount = zakatAmount / numInstallments;
            const roundedBaseAmount = Math.floor(rawBaseAmount * 100) / 100;
            const totalOfRoundedInstallments = roundedBaseAmount * numInstallments;
            const remainder = parseFloat((zakatAmount - totalOfRoundedInstallments).toFixed(2));
            const installments = [];
            let currentDate = new Date();
            for (let i = 0; i < numInstallments; i++) {
                const installmentAmount = (i === numInstallments - 1) ? roundedBaseAmount + remainder : roundedBaseAmount;
                if (frequency === 'monthly') currentDate.setMonth(currentDate.getMonth() + 1);
                else if (frequency === 'quarterly') currentDate.setMonth(currentDate.getMonth() + 3);
                else if (frequency === 'half-yearly') currentDate.setMonth(currentDate.getMonth() + 6);
                installments.push({
                    dueDate: currentDate.toISOString().slice(0, 10),
                    amount: parseFloat(installmentAmount.toFixed(2)),
                    status: 'pending',
                    paymentId: null
                });
            }
            const plan = {
                year,
                totalAmount: zakatAmount,
                frequency,
                installments
            };
            await saveData(STORES.plans, plan);
            showToast('ادائیگی کا پلان کامیابی سے بن گیا ہے۔', 'success');
            toggleModal('plan-modal', false);
            await renderUpcomingInstallments();
        }
        async function renderUpcomingInstallments() {
            const area = document.getElementById('upcoming-installments-area');
            const plans = await dbRequest(getStore(STORES.plans, 'readonly').getAll());
            let html = '';
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            let pendingInstallments = [];
            plans.forEach(plan => {
                plan.installments.forEach((inst, index) => {
                    if (inst.status === 'pending') {
                        pendingInstallments.push({ ...inst, year: plan.year, index: index });
                    }
                });
            });
            if (pendingInstallments.length === 0) {
                area.innerHTML = '';
                return;
            }
            pendingInstallments.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
            html += '<h3>آنے والی قسطیں</h3>';
            pendingInstallments.forEach(inst => {
                const dueDate = new Date(inst.dueDate);
                const timeDiff = dueDate.getTime() - today.getTime();
                const daysRemaining = Math.ceil(timeDiff / (1000 * 60 * 60 * 24));
                let className = 'installment-item';
                let dateText = `مقررہ تاریخ: ${new Date(inst.dueDate).toLocaleDateString('ur-PK')}`;
                if (daysRemaining < 0) {
                    className += ' overdue';
                    dateText += ` (${Math.abs(daysRemaining)} دن پہلے)`;
                } else if (daysRemaining <= 7) {
                    className += ' due-soon';
                    dateText += ` (${daysRemaining} دن میں)`;
                }
                html += `
                    <div class="${className}">
                        <div class="installment-details">
                            <strong>${formatCurrency(inst.amount)}</strong>
                            <span>${dateText}</span>
                        </div>
                        <div class="installment-actions">
                            <button class="btn-pay" onclick="recordInstallmentAsPaid(${inst.year}, ${inst.index})">
                                <i class="bi bi-check-circle-fill"></i> ادا شدہ نشان لگائیں
                            </button>
                        </div>
                    </div>
                `;
            });
            area.innerHTML = html;
        }
        async function recordInstallmentAsPaid(year, index) {
            const plan = await dbRequest(getStore(STORES.plans, 'readonly').get(year));
            if (!plan) return;
            const installment = plan.installments[index];
            showConfirmation(
                'ادائیگی کی تصدیق کریں؟',
                `کیا آپ واقعی ${formatCurrency(installment.amount)} کی قسط کو ادا شدہ کے طور پر نشان زد کرنا چاہتے ہیں؟`,
                async () => {
                    const paymentData = {
                        year: year,
                        amount: installment.amount,
                        date: new Date().toISOString().slice(0, 10),
                        recipient: 'Zakat Installment',
                        category: 'Installment',
                        notes: `Installment ${index + 1}/${plan.installments.length} for Zakat year ${year}.`,
                        impactTag: 'none'
                    };
                    const paymentId = await saveData(STORES.payments, paymentData);
                    plan.installments[index].status = 'paid';
                    plan.installments[index].paymentId = paymentId;
                    await saveData(STORES.plans, plan);
                    showToast('قسط کامیابی سے ادا ہو گئی۔', 'success');
                    await renderPaymentHistory();
                    await renderUpcomingInstallments();
                }
            );
        }
        function renderCharities() {
            const list = document.getElementById('charity-list');
            if (CHARITIES_DATA.length === 0) {
                list.innerHTML = `<p class="placeholder-text">کوئی ادارہ شامل نہیں کیا گیا۔</p>`;
                return;
            }
            list.innerHTML = CHARITIES_DATA.map(charity => `
                <div class="summary-card">
                    <div class="summary-content">
                        <h3 style="margin-bottom: 0.5rem; font-size: 1.4em;">${charity.name}</h3>
                        <p>${charity.description}</p>
                        <a href="${charity.website}" target="_blank" rel="noopener noreferrer" class="button-like-label" style="margin-top: 1rem; text-decoration: none;">ویب سائٹ دیکھیں <i class="bi bi-box-arrow-up-right"></i></a>
                    </div>
                </div>
            `).join('');
        }
        function showTab(tabId) {
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            document.querySelectorAll('nav button').forEach(b => b.classList.remove('active'));
            document.getElementById(tabId)?.classList.add('active');
            document.getElementById(`tab-${tabId.substring(0, 4)}`)?.classList.add('active');
            const handler = {
                dashboard: renderDashboard,
                charities: renderCharities,
                ushr: updateUshrMannDisplay,
                history: renderCalculationHistory,
                payments: async () => {
                    await populatePaymentYearSelect();
                    await populateRecipientSuggestions();
                    await renderPaymentHistory();
                    await setDefaultPaymentYear();
                    await renderUpcomingInstallments();
                },
                reports: () => {
                    populateReportYearFilter();
                    generateReport()
                },
                calculator: () => {
                    const yearInput = document.getElementById('year');
                    if (!yearInput.value) yearInput.value = new Date().getFullYear()
                },
                info: () => {
                    document.querySelector('.lang-btn.active').click()
                },
                'fidya-kaffara': updateFkForm
            }[tabId];
            if (handler) handler()
        }
        function updateUshrMannDisplay() {
            const kgInput = document.getElementById('produce-amount');
            const mannDisplay = document.getElementById('produce-amount-mann-display');
            const kg = parseFloat(kgInput.value) || 0;
            if (kg > 0) {
                const mann = kg / 40;
                mannDisplay.textContent = `≈ ${mann.toLocaleString('en-US', { maximumFractionDigits: 2 })} من`;
            } else {
                mannDisplay.textContent = '';
            }
        }

        document.getElementById('produce-amount').addEventListener('input', updateUshrMannDisplay);
        function updateFkForm() {
            const type = document.getElementById('fk-type').value;
            const quantityLabel = document.getElementById('fk-quantity-label');
            const costInput = document.getElementById('fk-cost');
            const KaffaraMapping = {
                'kaffara-fast': { label: 'افراد کی تعداد', quantity: 60 },
                'kaffara-oath': { label: 'افراد کی تعداد', quantity: 10 },
                'fidya': { label: 'دنوں کی تعداد', quantity: 1 }
            };
            const mapping = KaffaraMapping[type];
            if (mapping) {
                quantityLabel.textContent = mapping.label;
                document.getElementById('fk-quantity').value = mapping.quantity;
            }
            document.getElementById('fk-currency-symbol').textContent = appState.settings.currencySymbol || 'PKR';
            costInput.value = (appState.settings.currencySymbol === 'PKR') ? 90 : 1;
        }
        function setupFkEventListeners() {
            document.getElementById('fk-type').addEventListener('change', updateFkForm);
            document.getElementById('fk-form').addEventListener('submit', (event) => {
                event.preventDefault();
                const cost = parseFloat(document.getElementById('fk-cost').value);
                const quantity = parseInt(document.getElementById('fk-quantity').value);
                if (isNaN(cost) || isNaN(quantity) || cost <= 0 || quantity <= 0) {
                    showToast('براہ کرم درست لاگت اور تعداد درج کریں۔', 'error');
                    return;
                }
                const total = cost * quantity;
                const resultArea = document.getElementById('fk-result');
                resultArea.innerHTML = `<h3>کل واجب الادا رقم: <strong>${formatCurrency(total)}</strong></h3>`;
                resultArea.style.display = 'block';
            });
        }
        function showToast(message, type = 'info') {
            const container = document.getElementById('toast-container');
            const toast = document.createElement('div');
            toast.className = `toast ${type}`;
            const icons = {
                success: 'check-circle-fill',
                error: 'x-circle-fill',
                info: 'info-circle-fill'
            };
            toast.innerHTML = `<i class="bi bi-${icons[type]} toast-icon"></i> <span>${message}</span>`;
            container.prepend(toast);
            setTimeout(() => toast.classList.add('show'), 10);
            setTimeout(() => {
                toast.classList.remove('show');
                toast.addEventListener('transitionend', () => toast.remove())
            }, 5000)
        }
        async function autofillPaymentAmount() {
            const yearSelect = document.getElementById('payment-year');
            const amountInput = document.getElementById('payment-amount');
            const year = yearSelect.value ? parseInt(yearSelect.value) : null;
            amountInput.value = '';
            if (!year) return;
            try {
                const calc = await dbRequest(getStore(STORES.calculations, 'readonly').get(year));
                if (!calc || !calc.isZakatDue) return;
                const payments = await dbRequest(getStore(STORES.payments, 'readonly').index('year_idx').getAll(IDBKeyRange.only(year)));
                const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
                const remaining = Math.max(0, calc.zakatAmount - totalPaid);
                if (remaining > 0) {
                    amountInput.value = remaining;
                }
            } catch (error) {
                console.error("Failed to autofill payment amount:", error);
            }
        }
        function toggleModal(modalId, show) {
            const modal = document.getElementById(modalId);
            if (show) {
                modal.classList.add('active')
            } else {
                modal.classList.remove('active')
            }
        }
        function showConfirmation(title, message, onConfirm) {
            document.getElementById('modal-title').textContent = title;
            document.getElementById('modal-message').textContent = message;
            toggleModal('confirmation-modal', true);
            document.getElementById('modal-confirm-btn').onclick = () => {
                onConfirm();
                toggleModal('confirmation-modal', false)
            };
            document.getElementById('modal-cancel-btn').onclick = () => toggleModal('confirmation-modal', false)
        }
        function formatCurrency(value) {
            const num = Number(value) || 0;
            return `${num.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${appState.settings.currencySymbol || 'PKR'}`
        }
        function calculateConsecutiveYears(years) {
            if (years.length < 2) return years.length;
            const sortedYears = [...new Set(years)].sort((a, b) => a - b);
            let maxStreak = 0;
            let currentStreak = 0;
            if (sortedYears.length > 0) {
                maxStreak = 1;
                currentStreak = 1;
            }
            for (let i = 1; i < sortedYears.length; i++) {
                if (sortedYears[i] === sortedYears[i - 1] + 1) {
                    currentStreak++;
                } else {
                    currentStreak = 1;
                }
                if (currentStreak > maxStreak) {
                    maxStreak = currentStreak;
                }
            }
            return maxStreak;
        }
        async function renderMilestones() {
            const container = document.getElementById('milestones-container');
            container.innerHTML = '';
            const [calculations, payments] = await Promise.all([
                dbRequest(getStore(STORES.calculations, 'readonly').getAll()),
                dbRequest(getStore(STORES.payments, 'readonly').getAll())
            ]);
            const stats = {
                consecutiveYears: calculateConsecutiveYears(calculations.map(c => c.year)),
                totalPayments: payments.length,
                totalPaid: payments.reduce((sum, p) => sum + p.amount, 0),
                uniqueRecipients: new Set(payments.map(p => p.recipient).filter(Boolean)).size
            };
            const milestones = [
                {
                    condition: stats.consecutiveYears > 1,
                    icon: 'bi-calendar-check-fill',
                    color: '#006400',
                    title: 'مسلسل سال',
                    value: `${stats.consecutiveYears} سال`
                },
                {
                    condition: stats.totalPayments >= 10,
                    icon: 'bi-receipt-cutoff',
                    color: '#17a2b8',
                    title: 'کل ادائیگیاں',
                    value: `${stats.totalPayments} ادائیگیاں`
                },
                {
                    condition: stats.totalPaid > 0,
                    icon: 'bi-piggy-bank-fill',
                    color: '#28a745',
                    title: 'کل ادا شدہ رقم',
                    value: formatCurrency(stats.totalPaid)
                },
                {
                    condition: stats.uniqueRecipients >= 5,
                    icon: 'bi-people-fill',
                    color: '#ffc107',
                    title: 'منفرد وصول کنندگان',
                    value: `${stats.uniqueRecipients} لوگ/ادارے`
                }
            ];
            let milestonesHtml = '';
            milestones.forEach(m => {
                if (m.condition) {
                    milestonesHtml += `
                        <div class="summary-card">
                            <div class="summary-icon" style="background-color:${m.color}"><i class="${m.icon}"></i></div>
                            <div class="summary-content">
                                <p>${m.title}</p>
                                <h3>${m.value}</h3>
                            </div>
                        </div>`;
                }
            });
            if (milestonesHtml) {
                container.innerHTML = milestonesHtml;
            } else {
                container.innerHTML = `<p class="placeholder-text full-width">حساب کتاب اور ادائیگیاں شامل کریں تاکہ آپ اپنے سنگ میل دیکھ سکیں۔</p>`;
            }
        }
        function calculateZakat(data, prices, settings) {
            const { gold, silver, cash, businessGoods, receivables, liabilities, goldKarat } = data;
            const { goldPrice, silverPrice } = prices;
            const purityFactors = { 24: 1, 22: 22 / 24, 18: 18 / 24 };
            const pureGoldWeight = gold * purityFactors[goldKarat];
            const goldValue = pureGoldWeight * goldPrice;
            const silverValue = silver * silverPrice;
            const totalAssets = goldValue + silverValue + cash + businessGoods + receivables;
            const nisabValue = 52.5 * silverPrice;
            if (silverPrice <= 0) {
                return { message: "چاندی کی قیمت سیٹنگز میں درکار ہے۔", isZakatDue: false, zakatAmount: 0 };
            }
            let isNisabMet = false;
            let nisabDeterminationMessage = '';
            const hasOnlyGold = gold > 0 && silver === 0 && cash === 0 && businessGoods === 0 && receivables === 0;
            const hasOnlySilver = silver > 0 && gold === 0 && cash === 0 && businessGoods === 0 && receivables === 0;
            if (hasOnlyGold) {
                if (gold >= 7.5) {
                    isNisabMet = true;
                    nisabDeterminationMessage = `نصاب صرف سونے کی بنیاد پر مکمل ہے (7.5 تولے یا زیادہ)۔`;
                } else {
                    nisabDeterminationMessage = `نصاب مکمل نہیں (صرف سونا 7.5 تولے سے کم ہے)۔`;
                }
            } else if (hasOnlySilver) {
                if (silver >= 52.5) {
                    isNisabMet = true;
                    nisabDeterminationMessage = `نصاب صرف چاندی کی بنیاد پر مکمل ہے (52.5 تولے یا زیادہ)۔`;
                } else {
                    nisabDeterminationMessage = `نصاب مکمل نہیں (صرف چاندی 52.5 تولے سے کم ہے)۔`;
                }
            } else {
                if (totalAssets >= nisabValue) {
                    isNisabMet = true;
                    nisabDeterminationMessage = `نصاب بذریعہ قیمت (ملا جلا مال) مکمل ہے، کیونکہ کل اثاثوں کی مالیت (${formatCurrency(totalAssets)}) چاندی کے نصاب (${formatCurrency(nisabValue)}) سے زیادہ ہے۔`;
                } else {
                    nisabDeterminationMessage = `نصاب مکمل نہیں، کیونکہ کل اثاثوں کی مالیت (${formatCurrency(totalAssets)}) چاندی کے نصاب (${formatCurrency(nisabValue)}) سے کم ہے۔`;
                }
            }
            const zakatableAssetsAfterLiabilities = Math.max(0, totalAssets - liabilities);
            let zakatAmount = 0;
            if (isNisabMet) {
                zakatAmount = zakatableAssetsAfterLiabilities * 0.025;
            }
            const result = {
                inputs: data,
                prices: prices,
                goldValue: goldValue,
                silverValue: silverValue,
                totalAssets: totalAssets,
                zakatableAssets: zakatableAssetsAfterLiabilities,
                isZakatDue: isNisabMet,
                zakatAmount: zakatAmount,
                message: nisabDeterminationMessage,
                nisabValue: nisabValue
            };
            appState.currentCalculationResult = {
                year: data.year,
                ...data,
                ...prices,
                totalAssets: result.totalAssets,
                nisabValue: result.nisabValue,
                zakatableAssets: result.zakatableAssets,
                isZakatDue: result.isZakatDue,
                zakatAmount: result.zakatAmount,
                calculationDate: new Date().toISOString()
            };
            return result;
        }
        function displayCalculationResult(result) {
            const resultArea = document.getElementById('zakat-result');
            const saveBtn = document.getElementById('save-calc-btn');
            const planBtn = document.getElementById('create-plan-btn');
            resultArea.innerHTML = `
        <h3>نتیجہ</h3>
        <ul>
            <li>سونے کی قیمت: ${formatCurrency(result.goldValue)}</li>
            <li>چاندی کی قیمت: ${formatCurrency(result.silverValue)}</li>
            <li>دیگر اثاثے: ${formatCurrency(result.inputs.cash + result.inputs.businessGoods + result.inputs.receivables)}</li>
            <li><strong>کل اثاثے: ${formatCurrency(result.totalAssets)}</strong></li>
            <li>واجب الادا قرضے: ${formatCurrency(result.inputs.liabilities)}</li>
            <li><strong>کل قابلِ زکوٰۃ اثاثے: ${formatCurrency(result.zakatableAssets)}</strong></li>
        </ul>
        <p><em>${result.message}</em></p>
        <h4 style="margin-top:1rem">${result.isZakatDue ? `واجب الادا زکوٰۃ: <strong>${formatCurrency(result.zakatAmount)}</strong>` : '<strong>زکوٰۃ واجب الادا نہیں ہے۔</strong>'}</h4>
    `;
            resultArea.style.display = 'block';
            if (result.isZakatDue) {
                saveBtn.style.display = 'inline-flex';
                planBtn.style.display = 'inline-flex';
                appState.activePlan.year = result.inputs.year;
                appState.activePlan.totalAmount = result.zakatAmount;
            } else {
                saveBtn.style.display = 'none';
                planBtn.style.display = 'none';
            }
        }
        async function saveCalculation() {
            if (!appState.currentCalculationResult) {
                showToast("محفوظ کرنے کے لیے کوئی حساب موجود نہیں۔", 'error');
                return
            }
            const {
                year
            } = appState.currentCalculationResult;
            try {
                const existing = await dbRequest(getStore(STORES.calculations, 'readonly').get(year));
                if (existing) {
                    showConfirmation('اوور رائٹ کریں؟', `سال ${year} کا حساب پہلے سے موجود ہے۔ کیا آپ اسے تبدیل کرنا چاہتے ہیں؟`, async () => {
                        await saveData(STORES.calculations, appState.currentCalculationResult);
                        showToast(`سال ${year} کا حساب اپڈیٹ ہوگیا۔`, 'success');
                        appState.currentCalculationResult = null;
                        document.getElementById('save-calc-btn').style.display = 'none'
                    })
                } else {
                    await saveData(STORES.calculations, appState.currentCalculationResult);
                    showToast(`سال ${year} کا حساب محفوظ ہوگیا۔`, 'success');
                    appState.currentCalculationResult = null;
                    document.getElementById('save-calc-btn').style.display = 'none'
                }
            } catch (error) {
                showToast('حساب محفوظ کرنے میں خرابی۔', 'error');
                console.error(error)
            }
        }
        class Fraction {
            constructor(num, den = 1) {
                if (typeof num !== 'bigint') num = BigInt(num);
                if (typeof den !== 'bigint') den = BigInt(den);
                this.num = num;
                this.den = den;
                this.simplify();
            }
            gcd(a, b) {
                a = a > 0n ? a : -a;
                b = b > 0n ? b : -b;
                return b === 0n ? a : this.gcd(b, a % b);
            }
            simplify() {
                if (this.den === 0n) return;
                const commonDivisor = this.gcd(this.num, this.den);
                this.num /= commonDivisor;
                this.den /= commonDivisor;
                if (this.den < 0n) {
                    this.num = -this.num;
                    this.den = -this.den;
                }
            }
            toString() {
                return `${this.num}/${this.den}`;
            }
            add(other) {
                const newNum = this.num * other.den + other.num * this.den;
                const newDen = this.den * other.den;
                return new Fraction(newNum, newDen);
            }
            subtract(other) {
                const newNum = this.num * other.den - other.num * this.den;
                const newDen = this.den * other.den;
                return new Fraction(newNum, newDen);
            }
            multiply(other) {
                return new Fraction(this.num * other.num, this.den * other.den);
            }
            divide(other) {
                return new Fraction(this.num * other.den, this.den * other.num);
            }
            toDecimal() {
                if (this.den === 0n) return 0;
                return Number(this.num) / Number(this.den);
            }
        }
        const MirasCalculator = {
            calculate: function (inputs) {
                let log = [];
                let estate = Number(inputs.estate) || 0;
                let funeral = Number(inputs.funeral) || 0;
                let debt = Number(inputs.debt) || 0;
                let willInput = Number(inputs.will) || 0;
                log.push({
                    title: "ابتدائی حساب کتاب",
                    details: `کل ترکہ: ${formatCurrency(estate)}`
                });
                let estateAfterExpenses = estate - funeral - debt;
                if (estateAfterExpenses < 0) estateAfterExpenses = 0;
                let maxWill = estateAfterExpenses / 3;
                let acceptedWill = Math.min(willInput, maxWill);
                let netEstate = estateAfterExpenses - acceptedWill;
                if (netEstate < 0) netEstate = 0;
                log.push({
                    title: "اخراجات اور وصیت کی کٹوتی",
                    details: `تجہیز و تکفین: ${formatCurrency(funeral)}<br>قرض کی ادائیگی: ${formatCurrency(debt)}<br>جائز وصیت: ${formatCurrency(acceptedWill)} (زیادہ سے زیادہ ${formatCurrency(maxWill)} تک)<br><strong>تقسیم کے لیے قابلِ عمل جائیداد: ${formatCurrency(netEstate)}</strong>`
                });
                if (netEstate === 0) {
                    log.push({ title: "نتیجہ", details: "کٹوتیوں کے بعد تقسیم کے لیے کوئی جائیداد باقی نہیں ہے۔" });
                    return { log, shares: [], finalTable: [] };
                }
                let h = { ...inputs.heirs };
                let excluded = new Set();
                const hasSon = h.sons > 0;
                const hasDaughter = h.daughters > 0;
                const hasDescendant = hasSon || hasDaughter;
                const hasMaleDescendant = hasSon;
                const hasFemaleDescendant = hasDaughter;
                if (hasSon) {
                    ['سگے بھائی', 'سگی بہنیں', 'باپ شریک بھائی', 'باپ شریک بہنیں', 'ماں شریک بھائی/بہنیں'].forEach(p => excluded.add(p));
                }
                if (h.father) {
                    ['دادا', 'سگے بھائی', 'سگی بہنیں', 'باپ شریک بھائی', 'باپ شریک بہنیں'].forEach(p => excluded.add(p));
                }
                if (hasDescendant || h.father || h.pGrandfather) {
                    excluded.add('ماں شریک بھائی/بہنیں');
                }
                if (h.fullBrothers > 0) {
                    ['باپ شریک بھائی', 'باپ شریک بہنیں'].forEach(p => excluded.add(p));
                }
                if (h.fullSisters > 0 && hasDaughter && !hasSon) {
                    excluded.add('باپ شریک بہنیں');
                }
                if (h.pGrandfather && !h.father) {
                    ['باپ شریک بھائی', 'باپ شریک بہنیں'].forEach(p => excluded.add(p));
                }
                let hajblog = "محروم ہونے والے ورثاء (حجب):<br>";
                hajblog += excluded.size > 0 ? [...excluded].join('، ') + ' قریب ترین وارث کی موجودگی کی وجہ سے محروم ہیں۔' : "کوئی وارث محروم نہیں ہوا۔";
                log.push({ title: "حجب (Exclusion)", details: hajblog });
                let shares = {};
                let asabaList = new Set();
                const ONE = new Fraction(1, 1);
                let fardSharesTotal = new Fraction(0, 1);
                const addShare = (heir, fraction) => {
                    shares[heir] = fraction;
                    fardSharesTotal = fardSharesTotal.add(fraction);
                };
                if (h.husband) addShare('شوہر', hasDescendant ? new Fraction(1, 4) : new Fraction(1, 2));
                if (h.wives > 0) addShare(`بیوی/بیاں (${h.wives})`, hasDescendant ? new Fraction(1, 8) : new Fraction(1, 4));
                if (h.mother) {
                    const hasMultipleSiblings = (h.fullBrothers + h.fullSisters + h.paternalBrothers + h.paternalSisters + h.uterineSiblings) >= 2;
                    if (hasDescendant || hasMultipleSiblings) addShare('ماں', new Fraction(1, 6));
                    else addShare('ماں', new Fraction(1, 3));
                }
                if (h.father) {
                    if (hasMaleDescendant) addShare('باپ', new Fraction(1, 6));
                    else { asabaList.add('باپ'); if (hasFemaleDescendant) addShare('باپ', new Fraction(1, 6)); }
                }
                if (h.pGrandfather && !h.father) {
                    if (hasMaleDescendant) addShare('دادا', new Fraction(1, 6));
                    else { asabaList.add('دادا'); if (hasFemaleDescendant) addShare('دادا', new Fraction(1, 6)); }
                }
                if (h.mGrandmother && !h.mother) addShare('نانی', new Fraction(1, 6));
                if (h.pGrandmother && !h.mother) addShare('دادی', new Fraction(1, 6));
                if (hasSon) {
                    asabaList.add('بیٹے'); asabaList.add('بیٹیاں');
                } else if (h.daughters > 0) {
                    if (h.daughters === 1) addShare('بیٹی (1)', new Fraction(1, 2));
                    else addShare(`بیٹیاں (${h.daughters})`, new Fraction(2, 3));
                }
                if (!hasMaleDescendant && !h.father && !h.pGrandfather) {
                    if (h.fullBrothers > 0 && !excluded.has('سگے بھائی')) { asabaList.add('سگے بھائی'); asabaList.add('سگی بہنیں'); }
                    else if (h.fullSisters > 0 && !excluded.has('سگی بہنیں')) {
                        if (hasFemaleDescendant) { asabaList.add('سگی بہنیں'); }
                        else {
                            if (h.fullSisters === 1) addShare(`سگی بہن (1)`, new Fraction(1, 2));
                            else addShare(`سگی بہنیں (${h.fullSisters})`, new Fraction(2, 3));
                        }
                    }
                    if (h.uterineSiblings > 0 && !excluded.has('ماں شریک بھائی/بہنیں')) {
                        if (h.uterineSiblings === 1) addShare('ماں شریک بھائی/بہن (1)', new Fraction(1, 6));
                        else addShare(`ماں شریک بھائی/بہنیں (${h.uterineSiblings})`, new Fraction(1, 3));
                    }
                }
                let fardLog = "اصحاب الفروض (مقررہ حصے):<br>";
                Object.keys(shares).forEach(key => { fardLog += `${key}: ${shares[key].toString()}<br>`; });
                if (Object.keys(shares).length === 0) fardLog = "کوئی اصحاب الفروض وارث موجود نہیں۔";
                log.push({ title: "مقررہ حصے", details: fardLog });
                let remainder = ONE.subtract(fardSharesTotal);
                if (fardSharesTotal.num > fardSharesTotal.den) {
                    log.push({ title: "عول (Awl) کا اطلاق", details: `حصوں کا مجموعہ (${fardSharesTotal.toString()}) کل ترکہ سے بڑھ گیا ہے۔ تمام حصوں کو متناسب طور پر (${fardSharesTotal.toString()}) کی بنیاد پر کم کیا جائے گا۔` });
                    Object.keys(shares).forEach(key => {
                        shares[key] = shares[key].divide(fardSharesTotal);
                    });
                }
                else if (remainder.num > 0n && asabaList.size > 0) {
                    let asabaLog = "بقیہ حصہ (" + remainder.toString() + ") عصبات کو دیا جائے گا: " + [...asabaList].join(', ');
                    log.push({ title: "عصبات (Residuary)", details: asabaLog });
                    if (asabaList.has('بیٹے')) {
                        let parts = h.sons * 2 + h.daughters * 1;
                        if (h.sons > 0) shares['بیٹے'] = remainder.multiply(new Fraction(h.sons * 2, parts));
                        if (h.daughters > 0) shares['بیٹیاں'] = remainder.multiply(new Fraction(h.daughters, parts));
                    } else if (asabaList.has('باپ')) {
                        shares['باپ'] = (shares['باپ'] || new Fraction(0)).add(remainder);
                    } else if (asabaList.has('سگے بھائی')) {
                        let parts = h.fullBrothers * 2 + h.fullSisters * 1;
                        if (h.fullBrothers > 0) shares['سگے بھائی'] = remainder.multiply(new Fraction(h.fullBrothers * 2, parts));
                        if (h.fullSisters > 0) shares['سگی بہنیں'] = remainder.multiply(new Fraction(h.fullSisters, parts));
                    } else if (asabaList.has('سگی بہنیں')) {
                        shares['سگی بہنیں'] = remainder;
                    }
                }
                else if (remainder.num > 0n) {
                    let raddHeirs = {};
                    let raddTotal = new Fraction(0, 1);
                    Object.keys(shares).forEach(key => {
                        if (!key.includes('شوہر') && !key.includes('بیوی')) {
                            raddHeirs[key] = shares[key];
                            raddTotal = raddTotal.add(shares[key]);
                        }
                    });
                    if (raddTotal.num > 0n) {
                        log.push({ title: "رد (Radd) کا اطلاق", details: `کوئی عصبہ نہیں، لہذا بچا ہوا حصہ (${remainder.toString()}) مقررہ ورثاء (ماسوائے زوجین) میں ان کے حصوں کی نسبت سے تقسیم کیا جائے گا۔` });
                        Object.keys(raddHeirs).forEach(key => {
                            let raddPortion = remainder.multiply(shares[key].divide(raddTotal));
                            shares[key] = shares[key].add(raddPortion);
                        });
                    }
                }
                let finalTable = [];
                let totalAmount = 0;
                Object.keys(shares).forEach(key => {
                    const fraction = shares[key];
                    const amount = netEstate * fraction.toDecimal();
                    totalAmount += amount;
                    finalTable.push({
                        heir: key,
                        share: fraction.toString(),
                        amount: formatCurrency(amount)
                    });
                });
                finalTable.push({
                    heir: 'کل تقسیم شدہ',
                    share: '',
                    amount: formatCurrency(totalAmount),
                    isTotal: true
                });
                if (Math.abs(netEstate - totalAmount) > 0.01 && netEstate > 0) {
                    finalTable.push({
                        heir: 'غیر تقسیم شدہ / راؤنڈنگ فرق',
                        share: '',
                        amount: formatCurrency(netEstate - totalAmount),
                        isTotal: false
                    });
                }
                return { log, finalTable };
            },
            renderResult: function (result, resultArea) {
                resultArea.innerHTML = '';
                result.log.forEach(entry => {
                    const stepDiv = document.createElement('div');
                    stepDiv.className = 'result-step';
                    stepDiv.innerHTML = `<h4><i class="bi bi-check2-circle"></i> ${entry.title}</h4><p>${entry.details}</p>`;
                    resultArea.appendChild(stepDiv);
                });
                if (result.finalTable && result.finalTable.length > 0) {
                    const tableDiv = document.createElement('div');
                    tableDiv.className = 'result-step';
                    let tableHTML = `<h4><i class="bi bi-table"></i> حتمی تقسیم کا جدول</h4><div class="table-container"><table id="miras-final-table"><thead><tr><th>وارث</th><th>حصہ (نسبت)</th><th>رقم</th></tr></thead><tbody>`;
                    result.finalTable.forEach(row => {
                        tableHTML += `<tr class="${row.isTotal ? 'total-row' : ''}"><td>${row.heir}</td><td>${row.share}</td><td>${row.amount}</td></tr>`;
                    });
                    tableHTML += `</tbody></table></div>`;
                    tableDiv.innerHTML = tableHTML;
                    resultArea.appendChild(tableDiv);
                }
                resultArea.style.display = 'block';
                resultArea.scrollIntoView({ behavior: 'smooth' });
            }
        };
        function setupMirasListener() {
            document.getElementById('miras-form').addEventListener('submit', event => {
                event.preventDefault();
                const inputs = {
                    estate: document.getElementById('miras-estate').value,
                    funeral: document.getElementById('miras-funeral').value,
                    debt: document.getElementById('miras-debt').value,
                    will: document.getElementById('miras-will').value,
                    heirs: {
                        husband: document.querySelector('input[name="spouse"]:checked').value === 'husband',
                        wives: document.querySelector('input[name="spouse"]:checked').value === 'wife' ? parseInt(document.getElementById('miras-wives').value) : 0,
                        sons: parseInt(document.getElementById('miras-sons').value) || 0,
                        daughters: parseInt(document.getElementById('miras-daughters').value) || 0,
                        father: document.getElementById('miras-father').checked,
                        mother: document.getElementById('miras-mother').checked,
                        pGrandfather: document.getElementById('miras-paternal-grandfather').checked,
                        mGrandmother: document.getElementById('miras-maternal-grandmother').checked,
                        pGrandmother: document.getElementById('miras-paternal-grandmother').checked,
                        fullBrothers: parseInt(document.getElementById('miras-full-brothers').value) || 0,
                        fullSisters: parseInt(document.getElementById('miras-full-sisters').value) || 0,
                        paternalBrothers: parseInt(document.getElementById('miras-paternal-brothers').value) || 0,
                        paternalSisters: parseInt(document.getElementById('miras-paternal-sisters').value) || 0,
                        uterineSiblings: parseInt(document.getElementById('miras-uterine-siblings').value) || 0,
                    },
                    conditions: {
                        isKiller: document.getElementById('miras-killer').checked,
                        isNonMuslim: document.getElementById('miras-non-muslim').checked,
                    }
                };
                if (!inputs.estate) {
                    showToast('براہ کرم کل جائیداد کی رقم درج کریں۔', 'error');
                    return;
                }
                if (inputs.conditions.isKiller || inputs.conditions.isNonMuslim) {
                    showToast('نوٹ: قاتل اور غیر مسلم ورثاء کو وراثت سے خارج کر دیا جاتا ہے۔ کیلکولیشن یہ فرض کر رہی ہے کہ آپ نے ایسے ورثاء کو شمار نہیں کیا ہے۔', 'info');
                }
                const result = MirasCalculator.calculate(inputs);
                const resultArea = document.getElementById('miras-result-area');
                MirasCalculator.renderResult(result, resultArea);
            });
        }
        async function renderDashboard() {
            updateAnniversaryReminder();
            const store = getStore(STORES.calculations, 'readonly');
            const calculations = (await dbRequest(store.getAll())).sort((a, b) => b.year - a.year);
            const dueEl = document.getElementById('summary-due-amount');
            const paidEl = document.getElementById('summary-paid-amount');
            const remainingEl = document.getElementById('summary-remaining-amount');
            if (calculations.length === 0) {
                dueEl.textContent = paidEl.textContent = remainingEl.textContent = 'کوئی حساب نہیں';
                renderPaymentCategoryChart([]);
                return
            }
            const latestCalc = calculations[0];
            const paymentsStore = getStore(STORES.payments, 'readonly');
            const index = paymentsStore.index('year_idx');
            const payments = await dbRequest(index.getAll(IDBKeyRange.only(latestCalc.year)));
            const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
            const remaining = latestCalc.isZakatDue ? Math.max(0, latestCalc.zakatAmount - totalPaid) : 0;
            dueEl.textContent = formatCurrency(latestCalc.zakatAmount);
            paidEl.textContent = formatCurrency(totalPaid);
            remainingEl.textContent = formatCurrency(remaining);
            renderPaymentCategoryChart(payments);
            await renderMilestones();
        }
        function renderPaymentCategoryChart(payments) {
            const canvas = document.getElementById('payment-category-chart');
            const placeholder = document.getElementById('payment-chart-placeholder');
            if (paymentChart) paymentChart.destroy();
            if (payments.length === 0) {
                canvas.style.display = 'none';
                placeholder.style.display = 'block';
                return
            }
            canvas.style.display = 'block';
            placeholder.style.display = 'none';
            const categories = payments.reduce((acc, p) => {
                const category = p.category || 'غیر زمرہ بند';
                acc[category] = (acc[category] || 0) + p.amount;
                return acc
            }, {});
            paymentChart = new Chart(canvas.getContext('2d'), {
                type: 'doughnut',
                data: {
                    labels: Object.keys(categories),
                    datasets: [{
                        data: Object.values(categories),
                        backgroundColor: ['#006400', '#28a745', '#ffc107', '#17a2b8', '#6c757d', '#dc3545'],
                        borderColor: '#fff',
                        borderWidth: 2
                    }]
                },
                options: {
                    responsive: true,
                    plugins: {
                        legend: {
                            position: 'top',
                            labels: {
                                font: {
                                    family: "'Noto Nastaliq Urdu', serif"
                                }
                            }
                        },
                        tooltip: {
                            rtl: true,
                            textDirection: 'rtl',
                            bodyFont: {
                                family: "'Noto Nastaliq Urdu', serif"
                            }
                        }
                    }
                }
            })
        }
        function updatePriceInfoInCalculator() {
            const infoDiv = document.getElementById('calc-info-prices');
            if (appState.settings.goldPrice > 0 && appState.settings.silverPrice > 0) {
                infoDiv.innerHTML = `<i class="bi bi-info-circle"></i> موجودہ قیمتیں: سونا: ${formatCurrency(appState.settings.goldPrice)}، چاندی: ${formatCurrency(appState.settings.silverPrice)} فی تولہ۔`;
                infoDiv.style.borderColor = 'var(--info-color)'
            } else {
                infoDiv.innerHTML = `<i class="bi bi-exclamation-triangle"></i> براہ کرم 'سیٹنگز' میں سونے اور چاندی کی قیمتیں درج کریں۔`;
                infoDiv.style.borderColor = 'var(--warning-color)'
            }
        }
        async function renderCalculationHistory() {
            const list = document.getElementById('history-list');
            list.innerHTML = ``;
            try {
                const calculations = (await dbRequest(getStore(STORES.calculations, 'readonly').getAll())).sort((a, b) => b.year - a.year);
                if (calculations.length === 0) {
                    list.innerHTML = `<p class="placeholder-text">کوئی حسابی ریکارڈ موجود نہیں ہے۔</p>`;
                    return
                }
                list.innerHTML = calculations.map(calc => `<div class="history-item" onclick="showCalculationDetails(${calc.year})"><h3>سال: ${calc.year}</h3><span>${formatCurrency(calc.zakatAmount)}</span></div>`).join('')
            } catch (error) {
                list.innerHTML = `<p class="placeholder-text error-message">تاریخ لوڈ کرنے میں خرابی۔</p>`
            }
        }
        async function showCalculationDetails(year) {
            const calc = await dbRequest(getStore(STORES.calculations, 'readonly').get(year));
            if (!calc) return;
            document.getElementById('details-modal-title').innerText = `سال ${year} کی تفصیلات`;
            const body = document.getElementById('details-modal-body');
            body.innerHTML = `<table><tbody><tr><td>سونا (${calc.goldKarat}k)</td><td>${calc.gold} تولہ</td></tr><tr><td>چاندی</td><td>${calc.silver} تولہ</td></tr><tr><td>نقد رقم</td><td>${formatCurrency(calc.cash)}</td></tr><tr><td>مالِ تجارت</td><td>${formatCurrency(calc.businessGoods)}</td></tr><tr><td>وصول طلب قرضے</td><td>${formatCurrency(calc.receivables)}</td></tr><tr><td style="color:var(--error-color);">واجب الادا قرضے (منہا)</td><td style="color:var(--error-color);">${formatCurrency(calc.liabilities)}</td></tr><tr><td colspan="2"><hr></td></tr><tr><td>کل قابلِ زکوٰۃ اثاثے</td><td><strong>${formatCurrency(calc.zakatableAssets)}</strong></td></tr><tr><td>واجب الادا زکوٰۃ (2.5%)</td><td><strong>${formatCurrency(calc.zakatAmount)}</strong></td></tr></tbody></table>`;
            toggleModal('details-modal', true)
        }
        async function renderPaymentHistory() {
            const tbody = document.getElementById('payment-history-table-body');
            const year = document.getElementById('payment-history-year-filter').value;
            tbody.innerHTML = `<tr><td colspan="7" class="placeholder-text">لوڈ ہو رہا ہے...</td></tr>`;
            try {
                const store = getStore(STORES.payments, 'readonly');
                let payments;
                if (year) {
                    payments = await dbRequest(store.index('year_idx').getAll(IDBKeyRange.only(Number(year))))
                } else {
                    payments = await dbRequest(store.getAll())
                }
                payments.sort((a, b) => new Date(b.date) - new Date(a.date));
                if (payments.length === 0) {
                    tbody.innerHTML = `<tr><td colspan="7" class="placeholder-text">کوئی ادائیگی ریکارڈ موجود نہیں ہے۔</td></tr>`;
                    return
                }
                tbody.innerHTML = payments.map(p => `<tr><td>${p.year}</td><td>${new Date(p.date).toLocaleDateString('ur-PK')}</td><td>${formatCurrency(p.amount)}</td><td>${p.recipient || '-'}</td><td>${p.category || '-'}</td><td>${p.notes || '-'}</td><td><button class="secondary small" onclick="editPayment(${p.id})"><i class="bi bi-pencil-fill"></i></button><button class="danger small" onclick="confirmDeletePayment(${p.id})"><i class="bi bi-trash-fill"></i></button></td></tr>`).join('')
            } catch (error) {
                tbody.innerHTML = `<tr><td colspan="7" class="placeholder-text error-message">ادائیگیوں کی تاریخ لوڈ کرنے میں خرابی۔</td></tr>`
            }
        }
        function confirmDeletePayment(id) {
            showConfirmation('حذف کریں؟', 'کیا آپ واقعی اس ادائیگی کو حذف کرنا چاہتے ہیں؟', async () => {
                try {
                    await deleteData(STORES.payments, id);
                    showToast('ادائیگی حذف کر دی گئی۔', 'success');
                    renderPaymentHistory()
                } catch (error) {
                    showToast('ادائیگی حذف کرنے میں خرابی۔', 'error')
                }
            })
        }
        async function editPayment(id) {
            const payment = await dbRequest(getStore(STORES.payments, 'readonly').get(id));
            if (!payment) {
                showToast('ادائیگی نہیں ملی۔', 'error');
                return
            }
            appState.isEditingPayment = id;
            document.getElementById('payment-year').value = payment.year;
            document.getElementById('payment-amount').value = payment.amount;
            document.getElementById('payment-date').value = payment.date;
            document.getElementById('payment-recipient').value = payment.recipient;
            document.getElementById('payment-category').value = payment.category;
            document.getElementById('payment-impact-tag').value = payment.impactTag || 'none';
            document.getElementById('payment-notes').value = payment.notes;
            const submitBtn = document.querySelector('#payment-form button[type="submit"]');
            submitBtn.innerHTML = '<i class="bi bi-check-lg"></i> اپڈیٹ کریں';
            submitBtn.scrollIntoView({
                behavior: 'smooth'
            })
        }
        async function populateYearFilter(filterId, allOptionText) {
            const select = document.getElementById(filterId);
            select.innerHTML = `<option value="">${allOptionText}</option>`;
            const calcs = await dbRequest(getStore(STORES.calculations, 'readonly').getAll());
            const years = new Set(calcs.map(c => c.year));
            Array.from(years).sort((a, b) => b - a).forEach(year => {
                select.innerHTML += `<option value="${year}">${year}</option>`
            })
        }
        const populatePaymentHistoryYearFilter = () => populateYearFilter('payment-history-year-filter', 'تمام سال');
        const populateReportYearFilter = () => populateYearFilter('report-year-filter', 'سال منتخب کریں');
        async function populatePaymentYearSelect() {
            const select = document.getElementById('payment-year');
            select.innerHTML = '<option value="">سال منتخب کریں</option>';
            const calculations = await dbRequest(getStore(STORES.calculations, 'readonly').getAll());
            const payments = await dbRequest(getStore(STORES.payments, 'readonly').getAll());
            const paymentMap = payments.reduce((acc, p) => {
                acc[p.year] = (acc[p.year] || 0) + p.amount;
                return acc
            }, {});
            const allYears = new Set([...calculations.map(c => c.year), ...payments.map(p => p.year)]);
            Array.from(allYears).sort((a, b) => b - a).forEach(year => {
                const calcForYear = calculations.find(c => c.year === year);
                let label = String(year);
                if (calcForYear && calcForYear.zakatAmount > (paymentMap[year] || 0)) {
                    label += ` (بقایا)`
                }
                select.innerHTML += `<option value="${year}">${label}</option>`
            })
        }
        async function populateRecipientSuggestions() {
            const datalist = document.getElementById('recipient-suggestions');
            const payments = await dbRequest(getStore(STORES.payments, 'readonly').getAll());
            const recipients = new Set(payments.map(p => p.recipient).filter(Boolean));
            datalist.innerHTML = '';
            recipients.forEach(r => {
                datalist.innerHTML += `<option value="${r}">`
            })
        }
        async function setDefaultPaymentYear() {
            const calcs = await dbRequest(getStore(STORES.calculations, 'readonly').getAll());
            const payments = await dbRequest(getStore(STORES.payments, 'readonly').getAll());
            const paymentMap = payments.reduce((acc, p) => {
                acc[p.year] = (acc[p.year] || 0) + p.amount;
                return acc
            }, {});
            const yearsWithDue = calcs.filter(c => c.zakatAmount > (paymentMap[c.year] || 0)).map(c => c.year).sort((a, b) => b - a);
            let yearToSelect = '';
            const currentYear = new Date().getFullYear();
            if (yearsWithDue.includes(currentYear)) {
                yearToSelect = currentYear
            } else if (yearsWithDue.length > 0) {
                yearToSelect = yearsWithDue[0]
            }
            if (yearToSelect) {
                document.getElementById('payment-year').value = yearToSelect;
                document.getElementById('payment-history-year-filter').value = yearToSelect;
                await renderPaymentHistory();
                await autofillPaymentAmount();
            } else {
                document.getElementById('payment-amount').value = '';
            }
        }
        async function updateHeaderIslamicDate() {
            const displayElement = document.getElementById('islamic-date-display');
            try {
                const todayGregorianString = new Date().toISOString().slice(0, 10);
                const currentIslamicDate = await getIslamicDateFromGregorian(todayGregorianString);
                if (!currentIslamicDate) {
                    displayElement.textContent = '';
                    return;
                }
                const hijriMonths = ["محرم", "صفر", "ربیع الاول", "ربیع الثانی", "جمادی الاولی", "جمادی الآخر", "رجب", "شعبان", "رمضان", "شوال", "ذوالقعدة", "ذوالحجة"];
                const [day, month, year] = currentIslamicDate.split('-').map(Number);
                const formattedCurrentDate = `${day} ${hijriMonths[month - 1]} ${year}ھ`;
                let displayText = `موجودہ اسلامی تاریخ: ${formattedCurrentDate}`;
                const anniversaryIslamic = appState.settings.zakatAnniversaryIslamic;
                if (anniversaryIslamic) {
                    const [annivDay, annivMonth] = anniversaryIslamic.split('-').map(Number);
                    let targetIslamicYear = year;
                    if (month > annivMonth || (month === annivMonth && day > annivDay)) {
                        targetIslamicYear++;
                    }
                    const formattedAnnivMonth = hijriMonths[annivMonth - 1];
                    const nextZakatDate = `${annivDay} ${formattedAnnivMonth} ${targetIslamicYear}ھ`;
                    displayText += ` (آپکی اگلی زکوٰۃ: ${nextZakatDate})`;
                }
                displayElement.textContent = displayText;
            } catch (error) {
                console.error("Error updating header Islamic date:", error);
                displayElement.textContent = 'اسلامی تاریخ لوڈ نہیں ہو سکی۔';
            }
        }
        async function calculateHijriAge(event) {
            event.preventDefault();
            const birthDateGregorian = document.getElementById('birth-date-gregorian').value;
            const resultArea = document.getElementById('hijri-age-result');
            if (!birthDateGregorian) {
                showToast('براہ کرم تاریخ پیدائش درج کریں۔', 'error');
                return;
            }
            try {
                resultArea.innerHTML = `<p class="placeholder-text">حساب لگایا جا رہا ہے...</p>`;
                resultArea.style.display = 'block';
                const [birthDateHijri, currentDateHijri] = await Promise.all([
                    getIslamicDateFromGregorian(birthDateGregorian),
                    getIslamicDateFromGregorian(new Date().toISOString().slice(0, 10))
                ]);
                if (!birthDateHijri || !currentDateHijri) {
                    showToast('ہجری تاریخ حاصل کرنے میں ناکامی۔ براہ کرم دوبارہ کوشش کریں۔', 'error');
                    resultArea.style.display = 'none';
                    return;
                }
                const [birthDay, birthMonth, birthYear] = birthDateHijri.split('-').map(Number);
                const [currentDay, currentMonth, currentYear] = currentDateHijri.split('-').map(Number);
                let age = currentYear - birthYear;
                if (currentMonth < birthMonth || (currentMonth === birthMonth && currentDay < birthDay)) {
                    age--;
                }
                const hijriMonths = ["محرم", "صفر", "ربیع الاول", "ربیع الثانی", "جمادی الاولی", "جمادی الآخر", "رجب", "شعبان", "رمضان", "شوال", "ذوالقعدة", "ذوالحجة"];
                const formattedBirthDateHijri = `${birthDay} ${hijriMonths[birthMonth - 1]} ${birthYear}ھ`;
                resultArea.innerHTML = `
                    <h3>نتیجہ</h3>
                    <ul>
                        <li>آپ کی تاریخ پیدائش (ہجری): <strong>${formattedBirthDateHijri}</strong></li>
                        <li>آپ کی موجودہ ہجری عمر تقریباً: <strong>${age} سال</strong></li>
                    </ul>
                `;
                resultArea.style.display = 'block';
            } catch (error) {
                console.error("Hijri age calculation error:", error);
                showToast('عمر کا حساب لگانے میں خرابی۔', 'error');
                resultArea.style.display = 'none';
            }
        }
        async function getGregorianDateFromIslamic(islamicDateString) {
            const cacheKey = `gregorianDate_from_islamic_${islamicDateString}`;
            const cachedGregorianDate = localStorage.getItem(cacheKey);
            if (cachedGregorianDate) {
                console.log(`DEBUG: Gregorian date found in cache for Islamic date ${islamicDateString}:`, cachedGregorianDate);
                return cachedGregorianDate;
            }
            try {
                const response = await fetch(`https://api.aladhan.com/v1/hToG/${islamicDateString}`);
                if (!response.ok) {
                    console.error(`DEBUG: API Response not OK for hToG. Status: ${response.status}`);
                    throw new Error(`HTTP error! status: ${response.status}`);
                }
                const responseData = await response.json();
                console.log('DEBUG: Parsed API Response Data for hToG:', responseData);
                if (responseData && responseData.data) {
                    let gregorianData = null;
                    if (Array.isArray(responseData.data) && responseData.data.length > 0 && responseData.data[0].gregorian) {
                        gregorianData = responseData.data[0].gregorian;
                        console.log('DEBUG: Found gregorian data in array format (hToG).');
                    } else if (typeof responseData.data === 'object' && responseData.data.gregorian) {
                        gregorianData = responseData.data.gregorian;
                        console.log('DEBUG: Found gregorian data in object format (hToG).');
                    }
                    if (gregorianData && gregorianData.date) {
                        const [day, month, year] = gregorianData.date.split('-');
                        const gregorianDate = `${year}-${month}-${day}`;
                        localStorage.setItem(cacheKey, gregorianDate);
                        console.log("DEBUG: Gregorian date successfully extracted and cached from hToG:", gregorianDate);
                        return gregorianDate;
                    }
                }
                console.warn("DEBUG: Could not find valid gregorian data within responseData.data for hToG.", responseData);
                return null;
            } catch (error) {
                console.error("DEBUG: Error fetching Gregorian date from Islamic API:", error);
                return null;
            }
        }
        async function generateReport() {
            const year = document.getElementById('report-year-filter').value;
            const area = document.getElementById('report-area');
            area.style.display = 'none';
            if (year) {
                const calc = await dbRequest(getStore(STORES.calculations, 'readonly').get(Number(year)));
                if (!calc) {
                    area.innerHTML = `<p class="placeholder-text">سال ${year} کا ریکارڈ نہیں۔</p>`;
                    area.style.display = 'block';
                    return
                }
                const payments = await dbRequest(getStore(STORES.payments, 'readonly').index('year_idx').getAll(IDBKeyRange.only(Number(year))));
                const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
                const remaining = calc.isZakatDue ? Math.max(0, calc.zakatAmount - totalPaid) : 0;
                const impactCounts = payments.reduce((acc, p) => {
                    if (p.impactTag && p.impactTag !== 'none') {
                        acc[p.impactTag] = (acc[p.impactTag] || 0) + 1;
                    }
                    return acc;
                }, {});
                let impactSummaryHtml = '';
                if (Object.keys(impactCounts).length > 0) {
                    const impactItems = Object.entries(impactCounts).map(([tag, count]) => `<li><strong>${tag}:</strong> ${count} مرتبہ</li>`).join('');
                    impactSummaryHtml = `<div class="card" style="margin-top:1rem"><h3>اثرات کا خلاصہ</h3><p>اس سال آپ کی ادائیگیوں نے مندرجہ ذیل شعبوں میں مدد فراہم کی:</p><ul>${impactItems}</ul></div>`;
                }
                area.innerHTML = `<h2>سال ${year} کی زکوٰۃ رپورٹ</h2><div class="card"><h3>خلاصہ</h3><table><tbody><tr><td>واجب الادا زکوٰۃ</td><td>${formatCurrency(calc.zakatAmount)}</td></tr><tr><td>ادا شدہ زکوٰۃ</td><td>${formatCurrency(totalPaid)}</td></tr><tr><td>بقیہ زکوٰۃ</td><td style="color:${remaining > 0 ? 'var(--error-color)' : 'var(--success-color)'}; font-weight: bold;">${formatCurrency(remaining)}</td></tr></tbody></table></div><div class="card" style="margin-top:1rem"><h3>ادائیگیوں کی تفصیل</h3>${payments.length > 0 ? `<table><thead><th>تاریخ</th><th>رقم</th><th>وصول کنندہ</th><th>کیٹیگری</th></thead><tbody>${payments.map(p => `<tr><td>${new Date(p.date).toLocaleDateString('ur-PK')}</td><td>${formatCurrency(p.amount)}</td><td>${p.recipient || '-'}</td><td>${p.category || '-'}</td></tr>`).join('')}</tbody></table>` : `<p class="placeholder-text">اس سال کوئی ادائیگی نہیں کی گئی۔</p>`}</div>${impactSummaryHtml}`;
                area.style.display = 'block'
            }
            const calcs = await dbRequest(getStore(STORES.calculations, 'readonly').getAll());
            if (calcs.length > 0) {
                document.getElementById('yearly-comparison-chart').style.display = 'block';
                document.getElementById('yearly-chart-placeholder').style.display = 'none';
                const allPayments = await dbRequest(getStore(STORES.payments, 'readonly').getAll());
                renderYearlyComparisonChart(calcs, allPayments)
            } else {
                document.getElementById('yearly-comparison-chart').style.display = 'none';
                document.getElementById('yearly-chart-placeholder').style.display = 'block'
            }
        }
        function renderYearlyComparisonChart(calculations, allPayments) {
            if (yearlyChart) yearlyChart.destroy();
            const sortedCalcs = calculations.sort((a, b) => a.year - b.year);
            const labels = sortedCalcs.map(c => c.year);
            const dueData = sortedCalcs.map(c => c.zakatAmount);
            const paidData = sortedCalcs.map(c => {
                return allPayments.filter(p => p.year === c.year).reduce((sum, p) => sum + p.amount, 0)
            });
            yearlyChart = new Chart(document.getElementById('yearly-comparison-chart').getContext('2d'), {
                type: 'bar',
                data: {
                    labels,
                    datasets: [{
                        label: 'واجب الادا زکوٰۃ',
                        data: dueData,
                        backgroundColor: 'rgba(220, 53, 69, 0.7)',
                        borderColor: 'var(--error-color)',
                        borderWidth: 1
                    }, {
                        label: 'ادا شدہ زکوٰۃ',
                        data: paidData,
                        backgroundColor: 'rgba(40, 167, 69, 0.7)',
                        borderColor: 'var(--success-color)',
                        borderWidth: 1
                    }]
                },
                options: {
                    responsive: true,
                    scales: {
                        y: {
                            beginAtZero: true
                        }
                    },
                    plugins: {
                        legend: {
                            position: 'top',
                            labels: {
                                font: {
                                    family: "'Noto Nastaliq Urdu', serif"
                                }
                            }
                        },
                        tooltip: {
                            rtl: true,
                            textDirection: 'rtl',
                            bodyFont: {
                                family: "'Noto Nastaliq Urdu', serif"
                            }
                        }
                    }
                }
            })
        }
        async function exportData() {
            try {
                const dataToExport = {
                    settings: await dbRequest(getStore(STORES.settings, 'readonly').getAll()),
                    calculations: await dbRequest(getStore(STORES.calculations, 'readonly').getAll()),
                    payments: await dbRequest(getStore(STORES.payments, 'readonly').getAll())
                };
                const jsonString = JSON.stringify(dataToExport, null, 2);
                const blob = new Blob([jsonString], {
                    type: 'application/json'
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `zakat_backup_${new Date().toISOString().slice(0, 10)}.json`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                showToast('ڈیٹا کامیابی سے ایکسپورٹ ہو گیا۔', 'success')
            } catch (e) {
                showToast('ڈیٹا ایکسپورٹ کرنے میں خرابی۔', 'error')
            }
        }
        function importData() {
            const fileInput = document.getElementById('import-file');
            const file = fileInput.files[0];
            if (!file) return;
            document.getElementById('import-filename').textContent = file.name;
            showConfirmation('ڈیٹا امپورٹ کریں؟', 'موجودہ تمام ڈیٹا اوور رائٹ ہو جائے گا۔ کیا آپ واقعی آگے بڑھنا چاہتے ہیں؟', () => {
                const reader = new FileReader();
                reader.onload = async (event) => {
                    try {
                        const data = JSON.parse(event.target.result);
                        if (!data.settings || !data.calculations || !data.payments) throw new Error("Invalid file structure");
                        const tx = db.transaction(Object.values(STORES), 'readwrite');
                        await Promise.all([dbRequest(tx.objectStore(STORES.settings).clear()), dbRequest(tx.objectStore(STORES.calculations).clear()), dbRequest(tx.objectStore(STORES.payments).clear())]);
                        await Promise.all([...data.settings.map(item => dbRequest(tx.objectStore(STORES.settings).put(item))), ...data.calculations.map(item => dbRequest(tx.objectStore(STORES.calculations).put(item))), ...data.payments.map(item => dbRequest(tx.objectStore(STORES.payments).put(item)))]);
                        showToast('ڈیٹا کامیابی سے امپورٹ ہو گیا۔ ایپ دوبارہ لوڈ کی جا رہی ہے۔', 'success');
                        setTimeout(() => window.location.reload(), 2000)
                    } catch (e) {
                        showToast('ڈیٹا امپورٹ کرنے میں خرابی۔', 'error')
                    } finally {
                        fileInput.value = '';
                        document.getElementById('import-filename').textContent = 'کوئی فائل منتخب نہیں'
                    }
                };
                reader.readAsText(file)
            })
        }
        async function updateAnniversaryReminder() {
            const reminderDiv = document.getElementById('anniversary-reminder');
            const anniversaryIslamic = appState.settings.zakatAnniversaryIslamic;
            if (!anniversaryIslamic) {
                reminderDiv.innerHTML = `<i class="bi bi-info-circle"></i> اپنی زکوٰۃ کی سالگرہ کی تاریخ 'سیٹنگز' میں درج کریں تاکہ آپ کو یاد دہانی کروائی جا سکے۔`;
                return;
            }
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const todayGregorianString = today.toISOString().slice(0, 10);
            const [annivDay, annivMonth, annivYear] = anniversaryIslamic.split('-').map(Number);
            let nextAnniversaryIslamicDate = null;
            const currentIslamicDate = await getIslamicDateFromGregorian(todayGregorianString);
            if (!currentIslamicDate) {
                reminderDiv.innerHTML = `<i class="bi bi-exclamation-triangle"></i> اسلامی تاریخ کی یاد دہانی دستیاب نہیں۔`;
                return;
            }
            const [currentDay, currentMonth, currentYear] = currentIslamicDate.split('-').map(Number);
            let targetIslamicYear = currentYear;
            if (currentMonth > annivMonth || (currentMonth === annivMonth && currentDay > annivDay)) {
                targetIslamicYear++;
            }
            nextAnniversaryIslamicDate = `${annivDay}-${annivMonth}-${targetIslamicYear}`;
            const nextAnniversaryGregorianString = await getGregorianDateFromIslamic(nextAnniversaryIslamicDate);
            if (!nextAnniversaryGregorianString) {
                reminderDiv.innerHTML = `<i class="bi bi-exclamation-triangle"></i> اسلامی سالگرہ کی گریگورین تاریخ حاصل کرنے میں ناکامی۔`;
                return;
            }
            const nextAnniversaryGregorian = new Date(nextAnniversaryGregorianString);
            nextAnniversaryGregorian.setHours(0, 0, 0, 0);
            const timeDiff = nextAnniversaryGregorian.getTime() - today.getTime();
            const daysRemaining = Math.ceil(timeDiff / (1000 * 60 * 60 * 24));
            let message = `<i class="bi bi-calendar-heart"></i> آپ کی اگلی زکوٰۃ کی اسلامی سالگرہ ${anniversaryIslamic} کو ہے۔`;
            if (daysRemaining === 0) {
                message = `<i class="bi bi-calendar-heart-fill"></i> آج آپ کی زکوٰۃ کی اسلامی سالگرہ ہے! اپنا حساب لگانا نہ بھولیں۔`;
            } else if (daysRemaining > 0) {
                message += ` (${daysRemaining} دن باقی ہیں)`;
            } else {
                message = `<i class="bi bi-calendar-heart"></i> آپ کی اگلی زکوٰۃ کی اسلامی سالگرہ ${anniversaryIslamic} کو ہے۔`;
            }
            reminderDiv.innerHTML = message;
        }
        function requestNotificationPermission() {
            if (!('Notification' in window)) {
                showToast('یہ براؤزر اطلاعات کو سپورٹ نہیں کرتا۔', 'error');
                return
            }
            Notification.requestPermission().then(permission => {
                if (permission === "granted") {
                    showToast('اطلاعات فعال کر دی گئی ہیں۔', 'success');
                    checkAndShowNotification()
                } else if (permission === "denied") {
                    showToast('اطلاعات بلاک ہیں۔ براہ کرم براؤزر سیٹنگز سے فعال کریں۔', 'warning')
                } else {
                    showToast('اطلاعات کی اجازت نہیں دی گئی۔', 'info')
                }
            })
        }
        async function checkAndShowNotification() {
            if (!('Notification' in window) || Notification.permission !== "granted" || !appState.settings.zakatAnniversaryIslamic) return;

            const notificationStateJSON = localStorage.getItem('zakatNotificationState');
            let lastNotifiedState = null;
            try {
                if (notificationStateJSON) {
                    lastNotifiedState = JSON.parse(notificationStateJSON);
                }
            } catch (e) {
                console.error("Could not parse notification state.", e);
            }

            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const todayGregorianString = today.toISOString().slice(0, 10);

            const anniversaryIslamic = appState.settings.zakatAnniversaryIslamic;
            const [annivDay, annivMonth] = anniversaryIslamic.split('-').map(Number);
            const currentIslamicDate = await getIslamicDateFromGregorian(todayGregorianString);

            if (!currentIslamicDate) {
                console.warn("DEBUG: Could not get current Islamic date for notification check.");
                return;
            }

            const [currentDay, currentMonth, currentYear] = currentIslamicDate.split('-').map(Number);
            let targetIslamicYear = currentYear;
            if (currentMonth > annivMonth || (currentMonth === annivMonth && currentDay > annivDay)) {
                targetIslamicYear++;
            }

            const nextAnniversaryIslamicDate = `${annivDay}-${annivMonth}-${targetIslamicYear}`;
            const nextAnniversaryGregorianString = await getGregorianDateFromIslamic(nextAnniversaryIslamicDate);

            if (!nextAnniversaryGregorianString) {
                console.warn("DEBUG: Could not get next Gregorian anniversary date for notification check.");
                return;
            }

            const nextAnniversaryGregorian = new Date(nextAnniversaryGregorianString);
            nextAnniversaryGregorian.setHours(0, 0, 0, 0);
            const timeDiff = nextAnniversaryGregorian.getTime() - today.getTime();
            const daysRemaining = Math.ceil(timeDiff / (1000 * 60 * 60 * 24));

            if (daysRemaining >= 0 && daysRemaining <= 20) {
                const shouldNotify = !lastNotifiedState || lastNotifiedState.year !== targetIslamicYear || lastNotifiedState.days !== daysRemaining;

                if (shouldNotify) {
                    console.log(`DEBUG: Sending notification for ${daysRemaining} days remaining.`);
                    let notificationBody = `آپ کی زکوٰۃ کی اسلامی سالگرہ ${anniversaryIslamic} کو ہے۔`;
                    if (daysRemaining === 0) {
                        notificationBody = `آج آپ کی زکوٰۃ کی اسلامی سالگرہ ہے! اپنا حساب لگانا نہ بھولیں۔`;
                    } else {
                        notificationBody += ` (${daysRemaining} دن باقی ہیں)`;
                    }

                    const reg = await navigator.serviceWorker.ready;
                    reg.showNotification('زکوٰۃ کی یاد دہانی', {
                        body: notificationBody,
                        icon: 'icons/icon-192x192.png',
                        tag: 'zakat-reminder'
                    });

                    localStorage.setItem('zakatNotificationState', JSON.stringify({ year: targetIslamicYear, days: daysRemaining }));
                } else {
                    console.log(`DEBUG: Notification already sent for ${daysRemaining} days remaining.`);
                }
            }
        }
        async function autofillPaymentAmount() {
            const yearSelect = document.getElementById('payment-year');
            const amountInput = document.getElementById('payment-amount');
            const year = yearSelect.value ? parseInt(yearSelect.value) : null;
            amountInput.value = '';
            if (!year) return;
            try {
                const calc = await dbRequest(getStore(STORES.calculations, 'readonly').get(year));
                if (!calc || !calc.isZakatDue) return;
                const payments = await dbRequest(getStore(STORES.payments, 'readonly').index('year_idx').getAll(IDBKeyRange.only(year)));
                const totalPaid = payments.reduce((sum, p) => sum + p.amount, 0);
                const remaining = Math.max(0, calc.zakatAmount - totalPaid);
                if (remaining > 0) {
                    amountInput.value = remaining.toFixed(2)
                }
            } catch (error) {
                console.error("Failed to autofill payment amount:", error)
            }
        }
        async function getIslamicDateFromGregorian(gregorianDateString) {
            const cacheKey = `islamicDate_${gregorianDateString}`;
            const cachedIslamicDate = localStorage.getItem(cacheKey);
            if (cachedIslamicDate) {
                console.log(`DEBUG: Islamic date found in cache for ${gregorianDateString}:`, cachedIslamicDate);
                return cachedIslamicDate;
            }
            try {
                const [year, month, day] = gregorianDateString.split('-');
                const formattedDate = `${day}-${month}-${year}`;
                const response = await fetch(`https://api.aladhan.com/v1/gToH/${formattedDate}`);
                if (!response.ok) {
                    throw new Error(`HTTP error! status: ${response.status}`);
                }
                const responseData = await response.json();
                let hijriData = null;
                if (responseData && responseData.data) {
                    if (Array.isArray(responseData.data) && responseData.data.length > 0 && responseData.data[0].hijri) {
                        hijriData = responseData.data[0].hijri;
                    }
                    else if (typeof responseData.data === 'object' && responseData.data.hijri) {
                        hijriData = responseData.data.hijri;
                    }
                }
                if (hijriData) {
                    const islamicDate = `${hijriData.day}-${hijriData.month.number}-${hijriData.year}`;
                    localStorage.setItem(cacheKey, islamicDate);
                    return islamicDate;
                } else {
                    return null;
                }
            } catch (error) {
                return null;
            }
        }
        function setupEventListeners() {
            setupMirasListener();
            document.getElementById('hijri-age-form').addEventListener('submit', calculateHijriAge);
            document.getElementById('ushr-form').addEventListener('submit', event => {
                event.preventDefault();
                const produceAmount = parseFloat(document.getElementById('produce-amount').value);
                const pricePerKg = parseFloat(document.getElementById('price-per-kg').value);
                const irrigationType = parseFloat(document.getElementById('irrigation-type').value);
                const resultArea = document.getElementById('ushr-result');
                if (isNaN(produceAmount) || isNaN(pricePerKg) || produceAmount <= 0 || pricePerKg <= 0) {
                    showToast("برائے مہربانی پیداوار اور قیمت کی درست مقدار درج کریں۔", "error");
                    return;
                }
                document.getElementById('produce-amount').addEventListener('input', () => {
                    const kg = parseFloat(document.getElementById('produce-amount').value) || 0;
                    const mannDisplay = document.getElementById('produce-amount-mann-display');
                    if (kg > 0) {
                        const mann = kg / 40;
                        mannDisplay.textContent = `≈ ${mann.toLocaleString('en-US', { maximumFractionDigits: 2 })} من`;
                    } else {
                        mannDisplay.textContent = '';
                    }
                });
                const nisabKg = 653;
                let resultHTML = '';
                if (produceAmount < nisabKg) {
                    resultHTML = `<h3>عشر واجب نہیں ہے</h3><p>پیداوار کی مقدار نصاب (${nisabKg} کلوگرام) سے کم ہے۔</p>`;
                } else {
                    const totalValue = produceAmount * pricePerKg;
                    const ushrAmount = totalValue * irrigationType;
                    const ushrInKg = produceAmount * irrigationType;
                    const ushrInMann = ushrInKg / 40;
                    const ushrRatePercent = irrigationType * 100;
                    resultHTML = `
            <h3>نتیجہ</h3>
            <ul>
                <li>پیداوار کی کل مالیت: <strong>${formatCurrency(totalValue)}</strong></li>
                <li>لاگو شرح: <strong>${ushrRatePercent}%</strong></li>
            </ul>
            <h4 style="margin-top:1rem">واجب الادا عشر</h4>
            <ul>
                <li>مالیت میں: <strong>${formatCurrency(ushrAmount)}</strong></li>
                <li>پیداوار میں: <strong>${ushrInKg.toLocaleString('en-US', { maximumFractionDigits: 2 })} کلوگرام</strong> (تقریباً ${ushrInMann.toLocaleString('en-US', { maximumFractionDigits: 2 })} من)</li>
            </ul>
        `;
                }
                resultArea.innerHTML = resultHTML;
                resultArea.style.display = 'block';
            });
            document.getElementById('zakat-form').addEventListener('submit', event => {
                event.preventDefault();
                if ((parseFloat(document.getElementById('gold').value) > 0 && appState.settings.goldPrice <= 0) || appState.settings.silverPrice <= 0) {
                    showToast("براہ کرم پہلے 'سیٹنگز' میں سونے اور چاندی کی درست قیمتیں درج کریں۔", 'error');
                    showTab('settings');
                    return
                }
                const data = {
                    year: parseInt(document.getElementById('year').value),
                    goldKarat: parseInt(document.getElementById('gold-karat').value),
                    gold: parseFloat(document.getElementById('gold').value) || 0,
                    silver: parseFloat(document.getElementById('silver').value) || 0,
                    cash: parseFloat(document.getElementById('cash').value) || 0,
                    businessGoods: parseFloat(document.getElementById('business-goods').value) || 0,
                    receivables: parseFloat(document.getElementById('receivables').value) || 0,
                    liabilities: parseFloat(document.getElementById('liabilities').value) || 0,
                };
                if (!data.year) {
                    showToast("براہ کرم ایک درست سال درج کریں۔", 'error');
                    return
                }
                displayCalculationResult(calculateZakat(data, appState.settings, appState.settings));
            });
            document.getElementById('settings-form').addEventListener('submit', async event => {
                event.preventDefault();
                const settingsData = {
                    id: 'current',
                    goldPrice: parseFloat(document.getElementById('gold-price').value),
                    silverPrice: parseFloat(document.getElementById('silver-price').value),
                    currencySymbol: document.getElementById('currency-symbol').value,
                    zakatAnniversary: document.getElementById('zakat-anniversary').value,
                    calculationMethod: document.getElementById('calculation-method').value
                };
                if (isNaN(settingsData.goldPrice) || isNaN(settingsData.silverPrice) || !settingsData.currencySymbol) {
                    showToast("براہ کرم درست قیمتیں اور کرنسی کی علامت درج کریں۔", 'error');
                    return
                }
                if (settingsData.zakatAnniversary) {
                    try {
                        const islamicDate = await getIslamicDateFromGregorian(settingsData.zakatAnniversary);
                        if (islamicDate) {
                            settingsData.zakatAnniversaryIslamic = islamicDate;
                        } else {
                            showToast("اسلامی تاریخ حاصل کرنے میں ناکامی۔", 'warning');
                        }
                    } catch (error) {
                        console.error("Error fetching Islamic date:", error);
                        showToast("اسلامی تاریخ حاصل کرنے میں خرابی۔", 'error');
                    }
                } else {
                    settingsData.zakatAnniversaryIslamic = null;
                }
                await saveData(STORES.settings, settingsData);
                appState.settings = settingsData;
                showToast("سیٹنگز محفوظ ہو گئیں۔", 'success');
                updatePriceInfoInCalculator();
                updateAnniversaryReminder();
                updateHeaderIslamicDate();
                checkAndShowNotification()
            });
            document.getElementById('create-plan-btn').addEventListener('click', () => {
                document.getElementById('plan-total-amount').textContent = formatCurrency(appState.activePlan.totalAmount);
                toggleModal('plan-modal', true);
            });
            document.getElementById('plan-cancel-btn').addEventListener('click', () => toggleModal('plan-modal', false));
            document.getElementById('plan-form').addEventListener('submit', (e) => {
                e.preventDefault();
                createInstallmentPlan();
            });
            document.getElementById('payment-form').addEventListener('submit', async event => {
                event.preventDefault();
                const form = event.target;
                const paymentData = {
                    year: parseInt(document.getElementById('payment-year').value),
                    amount: parseFloat(document.getElementById('payment-amount').value),
                    date: document.getElementById('payment-date').value,
                    recipient: document.getElementById('payment-recipient').value.trim(),
                    category: document.getElementById('payment-category').value.trim(),
                    notes: document.getElementById('payment-notes').value.trim(),
                    impactTag: document.getElementById('payment-impact-tag').value
                };
                if (appState.isEditingPayment) paymentData.id = appState.isEditingPayment;
                if (!paymentData.year || !paymentData.amount || !paymentData.date) {
                    showToast('براہ کرم سال، رقم، اور تاریخ درج کریں۔', 'error');
                    return
                }
                await saveData(STORES.payments, paymentData);
                showToast(appState.isEditingPayment ? 'ادائیگی اپڈیٹ ہو گئی۔' : 'ادائیگی محفوظ ہو گئی۔', 'success');
                form.reset();
                appState.isEditingPayment = null;
                document.querySelector('#payment-form button[type="submit"]').innerHTML = '<i class="bi bi-plus-circle-fill"></i> ادائیگی محفوظ کریں';
                renderPaymentHistory();
                populateRecipientSuggestions();
                populatePaymentYearSelect()
            });
            document.getElementById('clear-data-btn').addEventListener('click', () => {
                showConfirmation('تمام ڈیٹا حذف کریں؟', 'یہ عمل واپس نہیں لیا جا سکتا! تمام حسابات، ادائیگیاں، اور سیٹنگز حذف ہو جائیں گی۔', async () => {
                    await db.close();
                    await indexedDB.deleteDatabase(DB_NAME);
                    showToast('تمام ڈیٹا حذف کر دیا گیا۔ ایپ دوبارہ لوڈ کی جا رہی ہے۔', 'success');
                    setTimeout(() => window.location.reload(), 2000)
                })
            });
            document.querySelectorAll('.lang-btn').forEach(btn => {
                btn.addEventListener('click', e => {
                    document.querySelectorAll('.lang-content').forEach(c => c.classList.remove('active'));
                    document.querySelectorAll('.lang-btn').forEach(b => b.classList.remove('active'));
                    const lang = e.target.dataset.lang;
                    document.getElementById(`lang-${lang}`).classList.add('active');
                    e.target.classList.add('active');
                    document.getElementById('info').dir = lang === 'en' ? 'ltr' : 'rtl'
                })
            });
            document.getElementById('fetch-prices-btn').addEventListener('click', fetchLivePrices);
            const updateRealTimeValue = (inputId, displayId, price, isGold = false) => {
                const input = document.getElementById(inputId);
                const display = document.getElementById(displayId);
                const value = parseFloat(input.value) || 0;
                if (value > 0 && price > 0) {
                    let finalValue = value * price;
                    if (isGold) {
                        const karat = parseInt(document.getElementById('gold-karat').value);
                        const purityFactors = {
                            24: 1,
                            22: 22 / 24,
                            18: 18 / 24
                        };
                        finalValue = value * purityFactors[karat] * price
                    }
                    display.textContent = `≈ ${formatCurrency(finalValue)}`
                } else {
                    display.textContent = ''
                }
            };
            document.getElementById('gold').addEventListener('input', () => updateRealTimeValue('gold', 'gold-value-display', appState.settings.goldPrice, true));
            document.getElementById('gold-karat').addEventListener('change', () => updateRealTimeValue('gold', 'gold-value-display', appState.settings.goldPrice, true));
            document.getElementById('silver').addEventListener('input', () => updateRealTimeValue('silver', 'silver-value-display', appState.settings.silverPrice));
            document.getElementById('details-modal-close-btn').onclick = () => toggleModal('details-modal', false);
            document.getElementById('enable-notifications-btn').onclick = requestNotificationPermission;
            document.getElementById('payment-year').addEventListener('change', autofillPaymentAmount)
        }
        document.addEventListener('DOMContentLoaded', async () => {
            try {
                await openDB();
                window.db = db;
                window.STORES = STORES;
                window.dbRequest = dbRequest;
                await loadSettings();
                updateHeaderIslamicDate();
                /* Load initial data  for actual prices for gold and silver
                await fetchLivePrices();
                */
                await fetchLivePrices();
                showTab('dashboard');
                setupEventListeners();
                setupFkEventListeners();
                await Promise.all([populatePaymentHistoryYearFilter(), populateReportYearFilter(), checkAndShowNotification()]);
                if ('serviceWorker' in navigator) {
                    navigator.serviceWorker.register('./sw.js').then(reg => console.log('Service Worker registered successfully', reg)).catch(err => console.error('Service Worker registration failed', err))
                }
            } catch (error) {
                console.error('Initialization failed:', error);
                document.body.innerHTML = `<div style="text-align:center;padding:2rem;color:var(--error-color);"><h1>ایپلی کیشن شروع کرنے میں خرابی</h1><p>براہ کرم یقینی بنائیں کہ آپ کا براؤزر IndexedDB کو سپورٹ کرتا ہے اور پرائیویٹ موڈ میں نہیں ہے۔</p></div>`
            }
        });	
    