
import React, { createContext, useState, useEffect, useCallback, useMemo, useReducer } from 'react';
import { get, set } from './idb-keyval';
import * as seedData from '../data/initialSeedData';
import type {
    AccountNode,
    ActivityLogEntry,
    CompanyInfo,
    Customer,
    FinancialYear,
    GeneralSettings,
    InventoryAdjustment,
    InventoryItem,
    JournalEntry,
    JournalLine,
    Notification,
    PriceQuote,
    PrintSettings,
    Purchase,
    PurchaseQuote,
    PurchaseReturn,
    RecentTransaction,
    Sale,
    SaleReturn,
    Supplier,
    TreasuryTransaction,
    User,
    UnitDefinition,
    PackingUnit,
    LineItem
} from '../types';

const debounce = (func: (...args: any[]) => void, delay: number) => {
    let timeoutId: ReturnType<typeof setTimeout>;
    return (...args: any[]) => {
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
            func(...args);
        }, delay);
    };
};

const updateBalancesRecursively = (nodes: AccountNode[], accountId: string, amount: number): { updated: boolean; change: number } => {
    let totalChange = 0;
    let nodeUpdatedInChildren = false;

    for (const node of nodes) {
        if (node.id === accountId) {
            node.balance = (node.balance || 0) + amount;
            return { updated: true, change: amount };
        }

        if (node.children) {
            const result = updateBalancesRecursively(node.children, accountId, amount);
            if (result.updated) {
                node.balance = (node.balance || 0) + result.change;
                nodeUpdatedInChildren = true;
                totalChange += result.change;
            }
        }
    }
    
    return { updated: nodeUpdatedInChildren, change: totalChange };
};

const findNodeRecursive = (nodes: AccountNode[], key: 'id' | 'code', value: string): AccountNode | null => {
    for (const node of nodes) {
        if (node[key] === value) return node;
        if (node.children) {
            const found = findNodeRecursive(node.children, key, value);
            if (found) return found;
        }
    }
    return null;
};

const migrateChartOfAccounts = (chart: AccountNode[]): AccountNode[] => {
    const newChart = JSON.parse(JSON.stringify(chart));
    const requiredAccounts = [
        { id: '1', name: 'الأصول', code: '1000', parentCode: null },
        { id: '2', name: 'الالتزامات', code: '2000', parentCode: null },
        { id: '3', name: 'حقوق الملكية', code: '3000', parentCode: null },
        { id: '4', name: 'الإيرادات والمصروفات', code: '4000', parentCode: null },
        { id: '1-1', name: 'الأصول المتداولة', code: '1100', parentCode: '1000' },
        { id: '1-1-3', name: 'العملاء', code: '1103', parentCode: '1100' },
        { id: '1-1-4', name: 'المخزون', code: '1104', parentCode: '1100' },
        { id: '2-1', name: 'الموردين', code: '2101', parentCode: '2000' },
        { id: '4-1', name: 'مبيعات محلية', code: '4101', parentCode: '4000' },
        { id: '4-2-4', name: 'تكلفة البضاعة المباعة', code: '4204', parentCode: '4200' },
    ];
    requiredAccounts.forEach(acc => {
        if (!findNodeRecursive(newChart, 'code', acc.code)) {
            const newNode = { id: acc.id, code: acc.code, name: acc.name, balance: 0, children: [] };
            if (acc.parentCode) {
                 const parent = findNodeRecursive(newChart, 'code', acc.parentCode);
                 if (parent) {
                     if (!parent.children) parent.children = [];
                     parent.children.push(newNode);
                 }
            } else {
                 newChart.push(newNode);
            }
        }
    });
    return newChart;
};

type AppSequences = typeof seedData.sequencesData & { costMigrationAppliedV2?: boolean; };
type AppState = {
    companyInfo: CompanyInfo;
    printSettings: PrintSettings;
    financialYear: FinancialYear;
    generalSettings: GeneralSettings;
    chartOfAccounts: AccountNode[];
    sequences: AppSequences;
    unitDefinitions: UnitDefinition[];
    journal: JournalEntry[];
    inventory: InventoryItem[];
    inventoryAdjustments: InventoryAdjustment[];
    sales: Sale[];
    priceQuotes: PriceQuote[];
    purchases: Purchase[];
    purchaseQuotes: PurchaseQuote[];
    saleReturns: SaleReturn[];
    purchaseReturns: PurchaseReturn[];
    treasury: TreasuryTransaction[];
    customers: Customer[];
    suppliers: Supplier[];
    users: User[];
    activityLog: ActivityLogEntry[];
    notifications: Notification[];
};

const initialState: AppState = {
    companyInfo: seedData.companyInfo,
    printSettings: seedData.printSettingsData,
    financialYear: seedData.financialYearData,
    generalSettings: seedData.generalSettingsData,
    chartOfAccounts: seedData.chartOfAccountsData,
    sequences: { ...seedData.sequencesData } as AppSequences,
    unitDefinitions: seedData.unitDefinitionsData,
    journal: seedData.journalData,
    inventory: seedData.inventoryData,
    inventoryAdjustments: seedData.inventoryAdjustmentsData,
    sales: seedData.salesData,
    priceQuotes: seedData.priceQuotesData,
    purchases: seedData.purchasesData,
    purchaseQuotes: seedData.purchaseQuotesData,
    saleReturns: seedData.saleReturnsData,
    purchaseReturns: seedData.purchaseReturnsData,
    treasury: seedData.treasuryData,
    customers: seedData.customersData,
    suppliers: seedData.suppliersData,
    users: seedData.usersData,
    activityLog: seedData.activityLogData,
    notifications: seedData.notificationsData,
};

function dataReducer(state: AppState, action: { type: string; payload?: any }): AppState {
    switch (action.type) {
        case 'SET_STATE': return action.payload;
        case 'ADD_LOG_AND_NOTIFICATION': return { ...state, activityLog: action.payload.log ? [action.payload.log, ...state.activityLog] : state.activityLog, notifications: action.payload.notification ? [action.payload.notification, ...state.notifications].slice(0, 50) : state.notifications, };
        case 'UPDATE_COMPANY_INFO': return { ...state, companyInfo: action.payload };
        case 'UPDATE_PRINT_SETTINGS': return { ...state, printSettings: action.payload };
        case 'UPDATE_FINANCIAL_YEAR': return { ...state, financialYear: action.payload };
        case 'UPDATE_GENERAL_SETTINGS': return { ...state, generalSettings: action.payload };
        case 'MARK_NOTIFICATION_READ': return { ...state, notifications: state.notifications.map(n => n.id === action.payload ? { ...n, read: true } : n) };
        case 'MARK_ALL_NOTIFICATIONS_READ': return { ...state, notifications: state.notifications.map(n => ({ ...n, read: true })) };
        case 'ADD_ACCOUNT':
            const addNodeToTree = (nodes: AccountNode[]): AccountNode[] => {
                return nodes.map(node => {
                    if (node.id === action.payload.parentId) { return { ...node, children: [...(node.children || []), action.payload.newAccount] }; }
                    if (node.children) { return { ...node, children: addNodeToTree(node.children) }; }
                    return node;
                });
            };
            const newChartOfAccounts = action.payload.parentId ? addNodeToTree(state.chartOfAccounts) : [...state.chartOfAccounts, action.payload.newAccount];
            return { ...state, chartOfAccounts: newChartOfAccounts, sequences: { ...state.sequences, account: state.sequences.account + 1 }, activityLog: [action.payload.log, ...state.activityLog] };
        case 'UPDATE_CHART_OF_ACCOUNTS': return { ...state, chartOfAccounts: action.payload.chartOfAccounts, activityLog: [action.payload.log, ...state.activityLog] };
        case 'SET_COLLECTION': return { ...state, ...action.payload };
        default: return state;
    }
}

interface DataContextType {
    companyInfo: CompanyInfo; printSettings: PrintSettings; financialYear: FinancialYear; generalSettings: GeneralSettings; chartOfAccounts: AccountNode[]; sequences: AppSequences; unitDefinitions: UnitDefinition[]; activityLog: ActivityLogEntry[]; notifications: Notification[]; currentUser: User | null; isDataLoaded: boolean; hasData: boolean; saveStatus: 'idle' | 'saving' | 'saved' | 'error'; dataManager: { datasets: { key: string; name: string }[]; activeDatasetKey: string | null; }; scannedItem: { item: InventoryItem; timestamp: number } | null; customers: Customer[]; suppliers: Supplier[]; users: User[]; inventory: InventoryItem[]; journal: JournalEntry[]; sales: Sale[]; priceQuotes: PriceQuote[]; purchases: Purchase[]; purchaseQuotes: PurchaseQuote[]; saleReturns: SaleReturn[]; purchaseReturns: PurchaseReturn[]; treasury: TreasuryTransaction[]; inventoryAdjustments: InventoryAdjustment[]; archivedCustomers: Customer[]; archivedSuppliers: Supplier[]; archivedUsers: User[]; archivedInventory: InventoryItem[]; archivedJournal: JournalEntry[]; archivedSales: Sale[]; archivedPurchases: Purchase[]; archivedSaleReturns: SaleReturn[]; archivedPurchaseReturns: PurchaseReturn[]; archivedTreasury: TreasuryTransaction[]; archivedInventoryAdjustments: InventoryAdjustment[]; allCustomers: Customer[]; allSuppliers: Supplier[]; allUsers: User[]; allInventory: InventoryItem[]; allJournal: JournalEntry[]; allSales: Sale[]; allPurchases: Purchase[]; allSaleReturns: SaleReturn[]; allPurchaseReturns: PurchaseReturn[]; allTreasury: TreasuryTransaction[]; allInventoryAdjustments: InventoryAdjustment[]; totalReceivables: number; totalPayables: number; inventoryValue: number; totalCashBalance: number; recentTransactions: RecentTransaction[]; topCustomers: any[]; treasuriesList: any[]; login: (username: string, password: string) => boolean; logout: () => void; showToast: (message: string, type?: 'success' | 'error') => void; toast: { show: boolean; message: string; type: 'success' | 'error' }; createNewDataset: (companyName: string) => void; switchDataset: (key: string) => void; renameDataset: (key: string, newName: string) => void; importData: (importedState: any) => void; resetTransactionalData: () => void; forceBalanceRecalculation: () => void; forceTreeRecalculation: () => void; processBarcodeScan: (barcode: string) => void; updateCompanyInfo: (info: CompanyInfo) => void; updatePrintSettings: (settings: PrintSettings) => void; updateFinancialYear: (year: FinancialYear) => void; updateGeneralSettings: (settings: GeneralSettings) => void; markNotificationAsRead: (id: string) => void; markAllNotificationsAsRead: () => void; addAccount: (accountData: { name: string; code: string; parentId: string | null }) => AccountNode; updateAccount: (accountData: { id: string; name: string; code: string; parentId: string | null }) => void; archiveAccount: (id: string) => { success: boolean; message: string }; updateAllOpeningBalances: (updates: any) => void; addUnitDefinition: (name: string) => UnitDefinition; addJournalEntry: (entryData: Omit<JournalEntry, 'id'>) => JournalEntry; updateJournalEntry: (entryData: Omit<JournalEntry, 'debit' | 'credit'>) => void; archiveJournalEntry: (id: string) => void; unarchiveJournalEntry: (id: string) => void; addSale: (saleData: Omit<Sale, 'id' | 'journalEntryId'>) => Sale; updateSale: (saleData: Sale) => Sale; archiveSale: (id: string) => { success: boolean, message: string }; unarchiveSale: (id: string) => void; addPriceQuote: (quoteData: Omit<PriceQuote, 'id' | 'status'>) => PriceQuote; updatePriceQuote: (quoteData: PriceQuote) => void; cancelPriceQuote: (quoteId: string) => void; convertQuoteToSale: (quoteId: string) => void; addPurchase: (purchaseData: Omit<Purchase, 'id' | 'journalEntryId'>) => Purchase; updatePurchase: (purchaseData: Purchase) => Purchase; archivePurchase: (id: string) => { success: boolean, message: string }; unarchivePurchase: (id: string) => void; addPurchaseQuote: (quoteData: Omit<PurchaseQuote, 'id' | 'status'>) => PurchaseQuote; updatePurchaseQuote: (quoteData: PurchaseQuote) => void; cancelPurchaseQuote: (quoteId: string) => void; convertQuoteToPurchase: (quoteId: string) => void; addSaleReturn: (returnData: Omit<SaleReturn, 'id' | 'journalEntryId'>) => SaleReturn; updateSaleReturn: (returnData: SaleReturn) => SaleReturn; deleteSaleReturn: (returnId: string) => { success: boolean, message: string }; unarchiveSaleReturn: (id: string) => void; addPurchaseReturn: (returnData: Omit<PurchaseReturn, 'id' | 'journalEntryId'>) => PurchaseReturn; updatePurchaseReturn: (returnData: PurchaseReturn) => PurchaseReturn; deletePurchaseReturn: (returnId: string) => { success: boolean, message: string }; unarchivePurchaseReturn: (id: string) => void; addTreasuryTransaction: (transactionData: Omit<TreasuryTransaction, 'id' | 'balance' | 'journalEntryId'>) => TreasuryTransaction; updateTreasuryTransaction: (id: string, transactionData: Omit<TreasuryTransaction, 'id' | 'balance' | 'journalEntryId' | 'treasuryAccountName'>) => void; transferTreasuryFunds: (fromTreasuryId: string, toTreasuryId: string, amount: number, notes: string) => void; addInventoryAdjustment: (adjustmentData: Omit<InventoryAdjustment, 'id' | 'journalEntryId'>) => InventoryAdjustment; updateInventoryAdjustment: (adjustmentData: InventoryAdjustment) => InventoryAdjustment; archiveInventoryAdjustment: (id: string) => { success: boolean, message: string }; unarchiveInventoryAdjustment: (id: string) => void; addUser: (userData: Omit<User, 'id'>) => void; updateUser: (userData: User) => void; archiveUser: (id: string) => { success: boolean; message: string }; unarchiveUser: (id: string) => void; addCustomer: (customerData: Omit<Customer, 'id'>) => Customer; updateCustomer: (customerData: Customer) => void; archiveCustomer: (id: string) => { success: boolean; message: string }; unarchiveCustomer: (id: string) => void; addSupplier: (supplierData: Omit<Supplier, 'id'>) => Supplier; updateSupplier: (supplierData: Supplier) => void; archiveSupplier: (id: string) => { success: boolean; message: string }; unarchiveSupplier: (id: string) => void; addItem: (itemData: Omit<InventoryItem, 'id'>) => InventoryItem; updateItem: (itemData: InventoryItem) => void; archiveItem: (id: string) => { success: boolean; message: string }; unarchiveItem: (id: string) => void; generateAndAssignBarcodesForMissing: () => void;
}

export const DataContext = createContext<DataContextType>(null!);

export const DataProvider = ({ children }: { children?: React.ReactNode }) => {
    const [state, dispatch] = useReducer(dataReducer, initialState);
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [isDataLoaded, setIsDataLoaded] = useState(false);
    const [hasData, setHasData] = useState(false);
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
    const [toast, setToast] = useState({ show: false, message: '', type: 'success' as 'success' | 'error' });
    const [scannedItem, setScannedItem] = useState<{ item: InventoryItem; timestamp: number } | null>(null);
    const [dataManager, setDataManager] = useState({ datasets: [] as { key: string; name: string }[], activeDatasetKey: null as string | null, });

    // --- FIX: Move showToast to top and wrap correctly ---
    const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
        setToast({ show: true, message, type });
        setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 3000);
    }, []);

    // --- Robust Balance Rebuilder ---
    const rebuildAllBalances = (draftState: AppState): AppState => {
        const newChart = JSON.parse(JSON.stringify(draftState.chartOfAccounts));
        const newCustomers = draftState.customers.map(c => ({ ...c, balance: 0 }));
        const newSuppliers = draftState.suppliers.map(s => ({ ...s, balance: 0 }));

        const resetBalances = (nodes: AccountNode[]) => { 
            nodes.forEach(n => { n.balance = 0; if (n.children) resetBalances(n.children); }); 
        };
        resetBalances(newChart);

        const customerAccId = findNodeRecursive(newChart, 'code', '1103')?.id;
        const supplierAccId = findNodeRecursive(newChart, 'code', '2101')?.id;

        // 1. معالجة القيود اليومية اليدوية (التي ليست مرتبطة بوحدات تلقائية)
        draftState.journal.filter(e => !e.isArchived && e.status === 'مرحل').forEach(entry => {
            entry.lines.forEach(line => updateBalancesRecursively(newChart, line.accountId, line.debit - line.credit));
            if (entry.relatedPartyId) {
                if (entry.relatedPartyType === 'customer') {
                    const c = newCustomers.find(x => x.id === entry.relatedPartyId);
                    if (c) c.balance += entry.lines.filter(l => l.accountId === customerAccId).reduce((s, l) => s + (l.debit - l.credit), 0);
                } else if (entry.relatedPartyType === 'supplier') {
                    const sup = newSuppliers.find(x => x.id === entry.relatedPartyId);
                    if (sup) sup.balance += entry.lines.filter(l => l.accountId === supplierAccId).reduce((s, l) => s + (l.credit - l.debit), 0);
                }
            }
        });

        // 2. معالجة الفواتير (الجزء المتبقي كذمم)
        draftState.sales.filter(s => !s.isArchived).forEach(s => { 
            const c = newCustomers.find(x => x.name === s.customer); 
            if(c) c.balance += (s.total - (s.paidAmount || 0)); 
        });
        draftState.purchases.filter(p => !p.isArchived).forEach(p => { 
            const s = newSuppliers.find(x => x.name === p.supplier); 
            if(s) s.balance += (p.total - (p.paidAmount || 0)); 
        });
        draftState.saleReturns.filter(r => !r.isArchived).forEach(r => { 
            const c = newCustomers.find(x => x.name === r.customer); 
            if(c) c.balance -= r.total; 
        });
        draftState.purchaseReturns.filter(r => !r.isArchived).forEach(r => { 
            const s = newSuppliers.find(x => x.name === r.supplier); 
            if(s) s.balance -= r.total; 
        });
        
        // 3. معالجة حركات الخزينة (المصدر الوحيد للنقدية)
        draftState.treasury.filter(t => !t.isArchived).forEach(t => {
            const amt = Math.abs(t.amount);
            const effect = t.type === 'سند قبض' ? amt : -amt;
            updateBalancesRecursively(newChart, t.treasuryAccountId, effect);
            
            if (t.partyType === 'customer') { 
                const c = newCustomers.find(x => x.id === t.partyId); 
                if(c) c.balance += (t.type === 'سند قبض' ? -amt : amt); 
            } else if (t.partyType === 'supplier') { 
                const s = newSuppliers.find(x => x.id === t.partyId); 
                if(s) s.balance += (t.type === 'سند صرف' ? -amt : amt); 
            }
        });

        draftState.chartOfAccounts = newChart;
        draftState.customers = newCustomers;
        draftState.suppliers = newSuppliers;
        return draftState;
    };

    const forceBalanceRecalculation = useCallback(() => {
        const sanitizedState = rebuildAllBalances(state);
        dispatch({ type: 'SET_COLLECTION', payload: sanitizedState });
        showToast("تمت إعادة مطابقة كافة الحسابات والأرصدة بنجاح.");
    }, [state, showToast]);

    useEffect(() => {
        const loadManager = async () => {
            const datasets = await get<{ key: string; name: string }[]>('datasets') || [];
            const activeKey = await get<string>('activeDatasetKey');
            if (activeKey && datasets.some(ds => ds.key === activeKey)) { setDataManager({ datasets, activeDatasetKey: activeKey }); } 
            else if (datasets.length > 0) { const firstKey = datasets[0].key; await set('activeDatasetKey', firstKey); setDataManager({ datasets, activeDatasetKey: firstKey }); } 
            else { setIsDataLoaded(true); }
        };
        loadManager();
    }, []);

    useEffect(() => {
        const loadData = async () => {
            if (!dataManager.activeDatasetKey) return;
            let savedData = await get<AppState>(dataManager.activeDatasetKey);
            if (savedData) {
                if (savedData.chartOfAccounts) { savedData.chartOfAccounts = migrateChartOfAccounts(savedData.chartOfAccounts); }
                // ضمان نظافة الحسابات عند التحميل
                savedData = rebuildAllBalances(savedData);
                dispatch({ type: 'SET_STATE', payload: savedData });
                setHasData(true);
            } else { setHasData(false); }
            setIsDataLoaded(true);
        };
        setIsDataLoaded(false);
        loadData();
    }, [dataManager.activeDatasetKey]);

    const debouncedSave = useCallback(debounce((dataToSave, key) => {
        if (!key) return; setSaveStatus('saving');
        set(key, dataToSave).then(() => setSaveStatus('saved')).catch(err => { console.error('Save failed:', err); setSaveStatus('error'); });
    }, 1500), []);

    useEffect(() => { if (isDataLoaded && hasData && dataManager.activeDatasetKey) { debouncedSave(state, dataManager.activeDatasetKey); } }, [state, isDataLoaded, hasData, dataManager.activeDatasetKey, debouncedSave]);
    
    const processBarcodeScan = useCallback((barcode: string) => {
        const item = state.inventory.find(i => i.barcode === barcode);
        if (item) { setScannedItem({ item, timestamp: Date.now() }); showToast(`تم التعرف على: ${item.name}`); } 
        else { showToast(`الباركود ${barcode} غير مسجل لأي صنف.`, 'error'); }
    }, [state.inventory, showToast]);

    const login = (username: string, password: string): boolean => {
        const user = state.users.find(u => u.username === username && u.password === password && !u.isArchived);
        if (user) { setCurrentUser(user); return true; }
        return false;
    };
    
    const logout = () => { setCurrentUser(null); };

    const createNewDataset = useCallback(async (companyName: string) => {
        const newKey = `dataset-${Date.now()}`;
        const newDataset = { key: newKey, name: companyName };
        const currentDatasets = await get<any[]>('datasets') || [];
        const newDatasets = [...currentDatasets, newDataset];
        await set('datasets', newDatasets);
        await set('activeDatasetKey', newKey);
        await set(newKey, { ...initialState, companyInfo: { ...initialState.companyInfo, name: companyName }});
        setDataManager({ datasets: newDatasets, activeDatasetKey: newKey });
    }, []);

    const switchDataset = async (key: string) => { await set('activeDatasetKey', key); setCurrentUser(null); setDataManager(p => ({ ...p, activeDatasetKey: key })); };
    const renameDataset = async (key: string, name: string) => {
        const datasets = (await get<any[]>('datasets') || []).map(ds => ds.key === key ? { ...ds, name } : ds);
        await set('datasets', datasets);
        if (dataManager.activeDatasetKey === key) dispatch({ type: 'UPDATE_COMPANY_INFO', payload: { ...state.companyInfo, name }});
        setDataManager(prev => ({ ...prev, datasets }));
    };
    
    const importData = async (importedState: any) => {
        if (!dataManager.activeDatasetKey) return;
        // تنظيف البيانات ومعالجتها قبل الحفظ
        if (importedState.treasury) {
            importedState.treasury = importedState.treasury.map((t: any) => ({ ...t, amount: Math.abs(t.amount) }));
        }
        // إعادة بناء عالم الحسابات بالكامل لضمان الدقة
        const sanitizedState = rebuildAllBalances(importedState);
        await set(dataManager.activeDatasetKey, sanitizedState);
        window.location.reload();
    };

    const resetTransactionalData = useCallback(() => {
        const resetState = {
            ...state,
            journal: [], sales: [], purchases: [], saleReturns: [], purchaseReturns: [], inventoryAdjustments: [], treasury: [],
            inventory: state.inventory.map(i => ({ ...i, stock: 0 })),
            customers: state.customers.map(c => ({ ...c, balance: 0 })),
            suppliers: state.suppliers.map(s => ({ ...s, balance: 0 })),
            sequences: { ...state.sequences, sale: 1, purchase: 1, saleReturn: 1, purchaseReturn: 1, journal: 1, treasury: 1, inventoryAdjustment: 1 }
        };
        dispatch({ type: 'SET_STATE', payload: resetState });
        showToast('تمت إعادة ضبط البيانات.');
    }, [state]);

    const addAccount = useCallback((accountData: any): AccountNode => {
        const newAccount = { id: `acc-${state.sequences.account}`, ...accountData, balance: 0, children: [] };
        dispatch({ type: 'ADD_ACCOUNT', payload: { newAccount, parentId: accountData.parentId, log: { id: `log-${Date.now()}`, timestamp: new Date().toISOString(), userId: currentUser?.id, username: currentUser?.name, action: 'إضافة حساب', details: `حساب ${newAccount.name}` } } });
        return newAccount;
    }, [state.sequences.account, currentUser]);

    const addJournalEntry = (entryData: Omit<JournalEntry, 'id'>): JournalEntry => {
        const newEntry = { id: `JE-${state.sequences.journal}`, ...entryData };
        const newChart = JSON.parse(JSON.stringify(state.chartOfAccounts));
        if (newEntry.status === 'مرحل') newEntry.lines.forEach((line: any) => updateBalancesRecursively(newChart, line.accountId, line.debit - line.credit));
        dispatch({ type: 'SET_COLLECTION', payload: { journal: [newEntry, ...state.journal], chartOfAccounts: newChart, sequences: { ...state.sequences, journal: state.sequences.journal + 1 } } });
        return newEntry;
    };

    const addSale = (saleData: Omit<Sale, 'id' | 'journalEntryId'>): Sale => {
        const frozenItems = saleData.items.map(item => ({ ...item, purchasePriceAtSale: state.inventory.find(i => i.id === item.itemId)?.purchasePrice || 0 }));
        const newSale: Sale = { ...saleData, id: `INV-${String(state.sequences.sale).padStart(3, '0')}`, items: frozenItems };
        const inventory = state.inventory.map(i => {
            const line = frozenItems.find(li => li.itemId === i.id); if (!line) return i;
            let qty = line.quantity; if (line.unitId !== 'base') { const pu = i.units.find(u => u.id === line.unitId); if (pu) qty *= pu.factor; }
            return { ...i, stock: i.stock - qty };
        });
        const customers = state.customers.map(c => c.name === newSale.customer ? { ...c, balance: c.balance + (newSale.total - (newSale.paidAmount || 0)) } : c);
        dispatch({ type: 'SET_COLLECTION', payload: { sales: [newSale, ...state.sales], inventory, customers, sequences: { ...state.sequences, sale: state.sequences.sale + 1 } } });
        return newSale;
    };

    // --- FIX: Define addSaleReturn function to resolve shorthand property error ---
    const addSaleReturn = (returnData: Omit<SaleReturn, 'id' | 'journalEntryId'>): SaleReturn => {
        const newReturn: SaleReturn = { ...returnData, id: `SRET-${String(state.sequences.saleReturn).padStart(3, '0')}` };
        const updatedInventory = state.inventory.map(i => {
            const line = newReturn.items.find(li => li.itemId === i.id); if (!line) return i;
            let qty = line.quantity; if (line.unitId !== 'base') { const pu = i.units.find(u => u.id === line.unitId); if (pu) qty *= pu.factor; }
            return { ...i, stock: i.stock + qty };
        });
        const updatedCustomers = state.customers.map(c => c.name === newReturn.customer ? { ...c, balance: c.balance - newReturn.total } : c);
        dispatch({ type: 'SET_COLLECTION', payload: { saleReturns: [newReturn, ...state.saleReturns], inventory: updatedInventory, customers: updatedCustomers, sequences: { ...state.sequences, saleReturn: state.sequences.saleReturn + 1 } } });
        return newReturn;
    };

    const addTreasuryTransaction = (transactionData: any): TreasuryTransaction => {
        const amt = Math.abs(transactionData.amount);
        const effectOnTreasury = transactionData.type === 'سند قبض' ? amt : -amt;
        const newTransaction = { id: `TR-${state.sequences.treasury}`, ...transactionData, amount: amt };
        
        const updatedCustomers = [...state.customers];
        const updatedSuppliers = [...state.suppliers];
        const newChart = JSON.parse(JSON.stringify(state.chartOfAccounts));

        updateBalancesRecursively(newChart, transactionData.treasuryAccountId, effectOnTreasury);

        if (transactionData.partyType === 'customer') {
            const c = updatedCustomers.find(x => x.id === transactionData.partyId);
            if (c) c.balance += (transactionData.type === 'سند قبض' ? -amt : amt);
        } else if (transactionData.partyType === 'supplier') {
            const s = updatedSuppliers.find(x => x.id === transactionData.partyId);
            if (s) s.balance += (transactionData.type === 'سند صرف' ? -amt : amt);
        }
        
        dispatch({ type: 'SET_COLLECTION', payload: { treasury: [newTransaction, ...state.treasury], customers: updatedCustomers, suppliers: updatedSuppliers, chartOfAccounts: newChart, sequences: { ...state.sequences, treasury: state.sequences.treasury + 1 } } });
        return newTransaction;
    };

    const addItem = (data: any) => {
        const newItem = { id: `ITM-${state.sequences.item}`, ...data, barcode: data.barcode || String(state.sequences.barcode) };
        dispatch({ type: 'SET_COLLECTION', payload: { inventory: [newItem, ...state.inventory], sequences: { ...state.sequences, item: state.sequences.item + 1, barcode: data.barcode ? state.sequences.barcode : state.sequences.barcode + 1 } } });
        return newItem;
    };

    // --- FIX: Define updateItem function to resolve shorthand property error ---
    const updateItem = (itemData: InventoryItem) => {
        dispatch({ type: 'SET_COLLECTION', payload: { inventory: state.inventory.map(i => i.id === itemData.id ? itemData : i) } });
    };

    const contextValue: DataContextType = {
        ...state, currentUser, isDataLoaded, hasData, saveStatus, dataManager, scannedItem, toast: { ...toast },
        archivedCustomers: state.customers.filter(c => c.isArchived),
        archivedSuppliers: state.suppliers.filter(s => s.isArchived),
        archivedUsers: state.users.filter(u => u.isArchived),
        archivedInventory: state.inventory.filter(i => i.isArchived),
        archivedJournal: state.journal.filter(j => j.isArchived),
        archivedSales: state.sales.filter(s => s.isArchived),
        archivedPurchases: state.purchases.filter(p => p.isArchived),
        archivedSaleReturns: state.saleReturns.filter(r => r.isArchived),
        archivedPurchaseReturns: state.purchaseReturns.filter(r => r.isArchived),
        archivedTreasury: state.treasury.filter(t => t.isArchived),
        archivedInventoryAdjustments: state.inventoryAdjustments.filter(a => a.isArchived),
        allCustomers: state.customers, allSuppliers: state.suppliers, allUsers: state.users, allInventory: state.inventory, allJournal: state.journal, allSales: state.sales, allPurchases: state.purchases, allSaleReturns: state.saleReturns, allPurchaseReturns: state.purchaseReturns, allTreasury: state.treasury, allInventoryAdjustments: state.inventoryAdjustments,
        totalReceivables: state.customers.reduce((s, c) => s + c.balance, 0),
        totalPayables: state.suppliers.reduce((s, sup) => s + sup.balance, 0),
        inventoryValue: state.inventory.reduce((s, i) => s + (i.stock * i.purchasePrice), 0),
        treasuriesList: useMemo(() => {
            const root = findNodeRecursive(state.chartOfAccounts, 'code', '1101');
            const list = root?.children || [];
            return [...list, { id: 'total', name: 'الإجمالي', balance: list.reduce((s, n) => s + (n.balance || 0), 0), isTotal: true }];
        }, [state.chartOfAccounts]),
        totalCashBalance: useMemo(() => {
            // المصدر الأدق: مجموع حركات الخزينة
            return state.treasury.filter(t => !t.isArchived).reduce((s, t) => {
                const amt = Math.abs(t.amount);
                return s + (t.type === 'سند قبض' ? amt : -amt);
            }, 0);
        }, [state.treasury]),
        recentTransactions: [], topCustomers: [],
        login, logout, showToast, createNewDataset, switchDataset, renameDataset, importData, resetTransactionalData, forceBalanceRecalculation, forceTreeRecalculation: forceBalanceRecalculation, processBarcodeScan, 
        updateCompanyInfo: (i) => dispatch({ type: 'UPDATE_COMPANY_INFO', payload: i }),
        updatePrintSettings: (s) => dispatch({ type: 'UPDATE_PRINT_SETTINGS', payload: s }),
        updateFinancialYear: (y) => dispatch({ type: 'UPDATE_FINANCIAL_YEAR', payload: y }),
        updateGeneralSettings: (g) => dispatch({ type: 'UPDATE_GENERAL_SETTINGS', payload: g }),
        markNotificationAsRead: (id) => dispatch({ type: 'MARK_NOTIFICATION_READ', payload: id }),
        markAllNotificationsAsRead: () => dispatch({ type: 'MARK_ALL_NOTIFICATIONS_READ' }),
        addAccount, 
        updateAccount: (d) => dispatch({ type: 'UPDATE_CHART_OF_ACCOUNTS', payload: { chartOfAccounts: state.chartOfAccounts, log: { id: `log-${Date.now()}`, timestamp: new Date().toISOString(), userId: currentUser?.id, username: currentUser?.name, action: 'تعديل حساب', details: `تعديل ${d.name}` } } }), 
        archiveAccount: (id) => ({ success: false, message: '' }),
        updateAllOpeningBalances: (u: any) => {}, 
        addUnitDefinition: (n: string) => { const u = { id: `U-${Date.now()}`, name: n }; dispatch({ type: 'SET_COLLECTION', payload: { unitDefinitions: [...state.unitDefinitions, u] } }); return u; },
        addJournalEntry, 
        updateJournalEntry: (e: any) => dispatch({ type: 'SET_COLLECTION', payload: { journal: state.journal.map(j => j.id === e.id ? e : j) } }), 
        archiveJournalEntry: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { journal: state.journal.map(j => j.id === id ? { ...j, isArchived: true } : j) } }), 
        unarchiveJournalEntry: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { journal: state.journal.map(j => j.id === id ? { ...j, isArchived: false } : j) } }), 
        addSale, 
        updateSale: (s: any) => { dispatch({ type: 'SET_COLLECTION', payload: { sales: state.sales.map(x => x.id === s.id ? s : x) } }); return s; }, 
        archiveSale: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { sales: state.sales.map(s => s.id === id ? { ...s, isArchived: true } : s) } }); return { success: true, message: '' }; }, 
        unarchiveSale: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { sales: state.sales.map(s => s.id === id ? { ...s, isArchived: false } : s) } }),
        addPriceQuote: (q: any) => { const n = { ...q, id: `QT-${state.sequences.priceQuote}` }; dispatch({ type: 'SET_COLLECTION', payload: { priceQuotes: [n, ...state.priceQuotes], sequences: { ...state.sequences, priceQuote: state.sequences.priceQuote + 1 } } }); return n; }, 
        updatePriceQuote: (q: any) => dispatch({ type: 'SET_COLLECTION', payload: { priceQuotes: state.priceQuotes.map(x => x.id === q.id ? q : x) } }), 
        cancelPriceQuote: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { priceQuotes: state.priceQuotes.map(q => q.id === id ? { ...q, status: 'ملغي' } : q) } }), 
        convertQuoteToSale: (id: string) => { const q = state.priceQuotes.find(x => x.id === id); if(q) addSale({ ...q, status: 'مستحقة' }); },
        addPurchase: (pData: any) => { const n = { ...pData, id: `BILL-${state.sequences.purchase}` }; dispatch({ type: 'SET_COLLECTION', payload: { purchases: [n, ...state.purchases], sequences: { ...state.sequences, purchase: state.sequences.purchase + 1 } } }); return n; }, 
        updatePurchase: (p: any) => { dispatch({ type: 'SET_COLLECTION', payload: { purchases: state.purchases.map(x => x.id === p.id ? p : x) } }); return p; }, 
        archivePurchase: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { purchases: state.purchases.map(p => p.id === id ? { ...p, isArchived: true } : p) } }); return { success: true, message: '' }; }, 
        unarchivePurchase: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { purchases: state.purchases.map(p => p.id === id ? { ...p, isArchived: false } : p) } }),
        addPurchaseQuote: (q: any) => { const n = { ...q, id: `PQT-${state.sequences.purchaseQuote}` }; dispatch({ type: 'SET_COLLECTION', payload: { purchaseQuotes: [n, ...state.purchaseQuotes], sequences: { ...state.sequences, purchaseQuote: state.sequences.purchaseQuote + 1 } } }); return n; }, 
        updatePurchaseQuote: (q: any) => dispatch({ type: 'SET_COLLECTION', payload: { purchaseQuotes: state.priceQuotes.map(x => x.id === q.id ? q : x) } }), 
        cancelPurchaseQuote: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { purchaseQuotes: state.purchaseQuotes.map(q => q.id === id ? { ...q, status: 'ملغي' } : q) } }), 
        convertQuoteToPurchase: (id: string) => { const q = state.purchaseQuotes.find(x => x.id === id); if(q) contextValue.addPurchase({ ...q, status: 'مستحقة' }); },
        addSaleReturn, 
        updateSaleReturn: (r: any) => { dispatch({ type: 'SET_COLLECTION', payload: { saleReturns: state.saleReturns.map(x => x.id === r.id ? r : x) } }); return r; }, 
        deleteSaleReturn: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { saleReturns: state.saleReturns.map(s => s.id === id ? { ...s, isArchived: true } : s) } }); return { success: true, message: '' }; }, 
        unarchiveSaleReturn: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { saleReturns: state.saleReturns.map(s => s.id === id ? { ...s, isArchived: false } : s) } }),
        addPurchaseReturn: (r: any) => { const n = { ...r, id: `PRET-${state.sequences.purchaseReturn}` }; dispatch({ type: 'SET_COLLECTION', payload: { purchaseReturns: [n, ...state.purchaseReturns], sequences: { ...state.sequences, purchaseReturn: state.sequences.purchaseReturn + 1 } } }); return n; }, 
        updatePurchaseReturn: (r: any) => { dispatch({ type: 'SET_COLLECTION', payload: { purchaseReturns: state.purchaseReturns.map(x => x.id === r.id ? r : x) } }); return r; }, 
        deletePurchaseReturn: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { purchaseReturns: state.purchaseReturns.map(p => p.id === id ? { ...p, isArchived: true } : p) } }); return { success: true, message: '' }; }, 
        unarchivePurchaseReturn: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { purchaseReturns: state.purchaseReturns.map(p => p.id === id ? { ...p, isArchived: false } : p) } }),
        addTreasuryTransaction, 
        updateTreasuryTransaction: (id: string, t: any) => dispatch({ type: 'SET_COLLECTION', payload: { treasury: state.treasury.map(x => x.id === id ? { ...x, ...t } : x) } }), 
        transferTreasuryFunds: (f: string, t: string, a: number, n: string) => {
            const from = state.chartOfAccounts.find(x => x.id === f);
            const to = state.chartOfAccounts.find(x => x.id === t);
            if(from && to) {
                addTreasuryTransaction({ date: new Date().toISOString().slice(0,10), type: 'سند صرف', treasuryAccountId: f, treasuryAccountName: from.name, amount: a, description: `تحويل إلى ${to.name}: ${n}` });
                addTreasuryTransaction({ date: new Date().toISOString().slice(0,10), type: 'سند قبض', treasuryAccountId: t, treasuryAccountName: to.name, amount: a, description: `تحويل من ${from.name}: ${n}` });
            }
        },
        addInventoryAdjustment: (a: any) => { const n = { ...a, id: `ADJ-${state.sequences.inventoryAdjustment}` }; dispatch({ type: 'SET_COLLECTION', payload: { inventoryAdjustments: [n, ...state.inventoryAdjustments], sequences: { ...state.sequences, inventoryAdjustment: state.sequences.inventoryAdjustment + 1 } } }); return n; }, 
        updateInventoryAdjustment: (a: any) => { dispatch({ type: 'SET_COLLECTION', payload: { inventoryAdjustments: state.inventoryAdjustments.map(x => x.id === a.id ? a : x) } }); return a; }, 
        archiveInventoryAdjustment: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { inventoryAdjustments: state.inventoryAdjustments.map(s => s.id === id ? { ...s, isArchived: true } : s) } }); return { success: true, message: '' }; }, 
        unarchiveInventoryAdjustment: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { inventoryAdjustments: state.inventoryAdjustments.map(s => s.id === id ? { ...s, isArchived: false } : s) } }),
        addUser: (u: any) => dispatch({ type: 'SET_COLLECTION', payload: { users: [...state.users, { ...u, id: `U-${Date.now()}` }] } }), 
        updateUser: (u: any) => dispatch({ type: 'SET_COLLECTION', payload: { users: state.users.map(x => x.id === u.id ? u : x) } }), 
        archiveUser: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { users: state.users.map(u => u.id === id ? { ...u, isArchived: true } : u) } }); return { success: true, message: '' }; }, 
        unarchiveUser: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { users: state.users.map(u => u.id === id ? { ...u, isArchived: false } : u) } }),
        addCustomer: (data: any) => { const n = { id: `C-${Date.now()}`, ...data }; dispatch({ type: 'SET_COLLECTION', payload: { customers: [...state.customers, n] } }); return n; },
        updateCustomer: (c: any) => dispatch({ type: 'SET_COLLECTION', payload: { customers: state.customers.map(x => x.id === c.id ? c : x) } }), 
        archiveCustomer: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { customers: state.customers.map(c => c.id === id ? { ...c, isArchived: true } : c) } }); return { success: true, message: '' }; }, 
        unarchiveCustomer: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { customers: state.customers.map(c => c.id === id ? { ...c, isArchived: false } : c) } }),
        addSupplier: (data: any) => { const n = { id: `S-${Date.now()}`, ...data }; dispatch({ type: 'SET_COLLECTION', payload: { suppliers: [...state.suppliers, n] } }); return n; },
        updateSupplier: (s: any) => dispatch({ type: 'SET_COLLECTION', payload: { suppliers: state.suppliers.map(x => x.id === s.id ? s : x) } }), 
        archiveSupplier: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { suppliers: state.suppliers.map(s => s.id === id ? { ...s, isArchived: true } : s) } }); return { success: true, message: '' }; }, 
        unarchiveSupplier: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { suppliers: state.suppliers.map(s => s.id === id ? { ...s, isArchived: false } : s) } }),
        addItem, updateItem, 
        archiveItem: (id: string) => { dispatch({ type: 'SET_COLLECTION', payload: { inventory: state.inventory.map(i => i.id === id ? { ...i, isArchived: true } : i) } }); return { success: true, message: '' }; }, 
        unarchiveItem: (id: string) => dispatch({ type: 'SET_COLLECTION', payload: { inventory: state.inventory.map(i => i.id === id ? { ...i, isArchived: false } : i) } }),
        generateAndAssignBarcodesForMissing: () => {}
    };
    return <DataContext.Provider value={contextValue}>{children}</DataContext.Provider>;
}
