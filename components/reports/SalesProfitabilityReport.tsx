
import React, { useContext, useMemo, useEffect, useCallback } from 'react';
import { DataContext } from '../../context/DataContext';
import DataTable from '../shared/DataTable';
import { InventoryItem, Sale, Customer, LineItem, PackingUnit } from '../../types';

interface ReportProps {
    startDate: string;
    endDate: string;
    customerId?: string;
    itemId?: string;
    itemCategoryId?: string;
    onDataReady: (props: { data: any[], columns: any[], name: string }) => void;
}

interface ProfitabilityGroup {
    itemId: string;
    itemName: string;
    totalQuantity: number;
    totalSales: number;
    totalCogs: number;
}

const SalesProfitabilityReport: React.FC<ReportProps> = ({ startDate, endDate, customerId, itemId, itemCategoryId, onDataReady }) => {
    const { sales, inventory, customers } = useContext(DataContext);

    const profitabilityData = useMemo(() => {
        const start = new Date(startDate);
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);

        const selectedCustomer = customerId ? customers.find((c: Customer) => c.id === customerId) : null;

        const filteredSales = sales.filter((sale: Sale) => {
            const saleDate = new Date(sale.date);
            const dateMatch = saleDate >= start && saleDate <= end;
            const customerMatch = !selectedCustomer || sale.customer === selectedCustomer.name;
            return dateMatch && customerMatch && !sale.isArchived;
        });

        let allLineItems: (LineItem & { saleId: string; customer: string; })[] = [];
        filteredSales.forEach((sale: Sale) => {
            sale.items.forEach((line: LineItem) => {
                allLineItems.push({
                    ...line,
                    saleId: sale.id,
                    customer: sale.customer,
                });
            });
        });

        const itemsWithCogs = allLineItems.map(line => {
            const inventoryItem = inventory.find((i: InventoryItem) => i.id === line.itemId);
            if (!inventoryItem) return { ...line, cogs: 0, category: '', quantityInBaseUnits: 0 };

            let quantityInBaseUnits = line.quantity;
            if (line.unitId !== 'base') {
                const packingUnit = inventoryItem.units.find((u: PackingUnit) => u.id === line.unitId);
                if (packingUnit && packingUnit.factor > 0) {
                    quantityInBaseUnits = line.quantity * packingUnit.factor;
                }
            }
            
            // الاعتماد الحصري على السعر المجمد.
            const frozenCost = line.purchasePriceAtSale ?? 0;
            const cogs = quantityInBaseUnits * frozenCost;
            
            return { ...line, cogs, quantityInBaseUnits, category: inventoryItem.category };
        });

        const filteredItems = itemsWithCogs.filter(line => {
            if (itemId) return line.itemId === itemId;
            if (itemCategoryId) return line.category === itemCategoryId;
            return true;
        });

        const groupedByItem = filteredItems.reduce((acc, line) => {
            if (!acc[line.itemId]) {
                acc[line.itemId] = {
                    itemId: line.itemId,
                    itemName: line.itemName,
                    totalQuantity: 0,
                    totalSales: 0,
                    totalCogs: 0,
                };
            }
            acc[line.itemId].totalQuantity += line.quantityInBaseUnits;
            acc[line.itemId].totalSales += line.total;
            acc[line.itemId].totalCogs += line.cogs;
            return acc;
        }, {} as Record<string, ProfitabilityGroup>);

        return Object.values(groupedByItem).map((item: ProfitabilityGroup) => {
            const profit = item.totalSales - item.totalCogs;
            const margin = item.totalSales > 0 ? (profit / item.totalSales) * 100 : 0;
            return {
                ...item,
                profit,
                margin,
            };
        });

    }, [sales, inventory, customers, startDate, endDate, customerId, itemId, itemCategoryId]);

    const columns = useMemo(() => [
        { header: 'الصنف', accessor: 'itemName', sortable: true },
        { header: 'الكمية', accessor: 'totalQuantity', render: (row: any) => row.totalQuantity.toLocaleString(), sortable: true },
        { header: 'إجمالي المبيعات', accessor: 'totalSales', render: (row: any) => `${row.totalSales.toLocaleString()} ج.م`, sortable: true },
        { header: 'إجمالي التكلفة (المجمدة)', accessor: 'totalCogs', render: (row: any) => `${row.totalCogs.toLocaleString()} ج.م`, sortable: true },
        { header: 'إجمالي الربح', accessor: 'profit', render: (row: any) => <span className={`font-bold ${row.profit >= 0 ? 'text-green-600' : 'text-red-600'}`}>{row.profit.toLocaleString()} ج.م</span>, sortable: true },
        { header: 'هامش الربح', accessor: 'margin', render: (row: any) => `${row.margin.toFixed(1)}%`, sortable: true },
    ], []);
    
    const calculateFooter = useCallback((data: any[]) => {
        const totalSales = data.reduce((sum, item) => sum + item.totalSales, 0);
        const totalCogs = data.reduce((sum, item) => sum + item.totalCogs, 0);
        const totalProfit = data.reduce((sum, item) => sum + item.profit, 0);
        
        return {
            totalQuantity: 'الإجماليات',
            totalSales: `${totalSales.toLocaleString()}`,
            totalCogs: `${totalCogs.toLocaleString()}`,
            profit: `${totalProfit.toLocaleString()}`,
        };
    }, []);

    const reportName = `Sales-Profitability-${startDate}-to-${endDate}`;
    
    useEffect(() => {
        onDataReady({ data: profitabilityData, columns, name: reportName });
    }, [profitabilityData, onDataReady, columns, reportName]);

    return (
        <div id="printable-report">
            <div className="p-6">
                <div className="flex justify-between items-center mb-4">
                    <div>
                        <h3 className="text-xl font-bold text-gray-800 dark:text-gray-100">ملخص ربحية المبيعات (بتكلفة مجمدة نهائياً)</h3>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                             الفترة من {startDate} إلى {endDate}
                        </p>
                    </div>
                </div>
                <DataTable 
                    columns={columns} 
                    data={profitabilityData} 
                    calculateFooter={calculateFooter}
                    searchableColumns={['itemName']}
                />
            </div>
        </div>
    );
};

export default SalesProfitabilityReport;
