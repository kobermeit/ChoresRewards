import React, { useState, useMemo, useEffect } from 'react';
import { Modal } from '../../../components/common/Modal';
import { Button, IconButton, Badge, StoreSelector, SearchInput } from '../../../components/ui';
import { ShoppingCatalogItem, ShoppingPurchaseLogItem, ShoppingStore } from '../../../types';
import { apiPost } from '../../../api';
import { useApp } from '../../../context/AppContext';
import { renderStoreIcon } from '../../meals/mealUtils';

export type ShoppingIntelTab = 'popular' | 'suggested' | 'history' | 'catalog';

export interface ShoppingIntelligenceModalProps {
  open: boolean;
  initialTab: ShoppingIntelTab;
  onClose: () => void;
  frequentlyAdded: ShoppingCatalogItem[];
  suggested: ShoppingCatalogItem[];
  history: ShoppingPurchaseLogItem[];
  catalog: ShoppingCatalogItem[];
  onBatchAddItems: (items: Array<{ name: string; store: string; qty?: string }>) => Promise<boolean> | boolean;
  onAddNewStore?: () => void;
}

interface UnifiedRow {
  rowKey: string;
  catalogId?: number;
  normalizedKey: string;
  name: string;
  storeId: string;
  qty?: string;
  timesAdded: number;
  timesPurchased: number;
  avgIntervalDays: number | null;
  lastPurchasedAt: string | null;
  lastAddedAt: string | null;
  purchasedAt?: string;
  daysSinceLast: number | null;
  cyclePercent: number | null;
  isStaple: boolean;
  isActive: boolean;
}

const TABLE_GRID_COLUMNS = 'minmax(0, 1fr) 92px 136px';
const UNIFORM_PILL_STYLE: React.CSSProperties = {
  padding: '4px 10px',
  fontSize: '0.75rem',
  lineHeight: 1.2,
  fontWeight: 700,
  whiteSpace: 'nowrap',
  borderRadius: 999,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 5,
};

export const ShoppingIntelligenceModal: React.FC<ShoppingIntelligenceModalProps> = ({
  open,
  initialTab,
  onClose,
  frequentlyAdded,
  suggested,
  history,
  catalog,
  onBatchAddItems,
  onAddNewStore,
}) => {
  const { data, showToast, confirm, refresh } = useApp();
  const [activeTab, setActiveTab] = useState<ShoppingIntelTab>(initialTab);
  const [searchTerm, setSearchTerm] = useState('');
  const [storeFilter, setStoreFilter] = useState('all');
  const [staplesOnly, setStaplesOnly] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sortField, setSortField] = useState<'name' | 'store' | 'staple' | null>(null);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc' | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setSelectedKeys(new Set());
      setSearchTerm('');
      setStoreFilter('all');
      setStaplesOnly(false);
      setSortField(null);
      setSortDirection(null);
    }
  }, [open, initialTab]);

  const handleSwitchTab = (tab: ShoppingIntelTab) => {
    setActiveTab(tab);
    setSelectedKeys(new Set());
    if (tab !== 'catalog') setStaplesOnly(false);
  };

  const handleSort = (field: 'name' | 'store' | 'staple') => {
    if (sortField !== field) {
      setSortField(field);
      setSortDirection('asc');
    } else if (sortDirection === 'asc') {
      setSortDirection('desc');
    } else {
      setSortField(null);
      setSortDirection(null);
    }
  };

  const stores: ShoppingStore[] = useMemo(() => {
    return (data?.shopping?.stores || data?.shopping_list?.stores || []) as ShoppingStore[];
  }, [data?.shopping?.stores, data?.shopping_list?.stores]);

  const storeMap = useMemo(() => {
    const map: Record<string, { name: string; icon?: string }> = {};
    stores.forEach((s) => {
      map[s.id.toLowerCase()] = { name: s.name, icon: s.icon };
    });
    return map;
  }, [stores]);

  const getStoreDisplay = (storeId?: string) => {
    const id = (storeId || stores[0]?.id || 'aldi').toLowerCase();
    if (storeMap[id]) {
      return { name: storeMap[id].name, icon: storeMap[id].icon || '🛒' };
    }
    const clean = id.replace(/[-_]\d+$/, '').replace(/[-_]+/g, ' ');
    const words = clean.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1));
    return { name: words.join(' '), icon: '🏪' };
  };

  const formatShortDate = (isoStr: string | null | undefined) => {
    if (!isoStr) return null;
    try {
      return new Date(isoStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return null;
    }
  };

  const catalogById = useMemo(() => {
    const map = new Map<number, ShoppingCatalogItem>();
    catalog.forEach((c) => map.set(c.id, c));
    return map;
  }, [catalog]);

  const rawRows: UnifiedRow[] = useMemo(() => {
    const mapCatalog = (c: ShoppingCatalogItem, prefix: string): UnifiedRow => ({
      rowKey: `${prefix}:${c.id}:${c.normalized_key}`,
      catalogId: c.id,
      normalizedKey: c.normalized_key,
      name: c.name,
      storeId: c.default_store || stores[0]?.id || 'aldi',
      timesAdded: c.times_added || 0,
      timesPurchased: c.times_purchased || 0,
      avgIntervalDays: c.avg_interval_days ?? null,
      lastPurchasedAt: c.last_purchased_at,
      lastAddedAt: c.last_added_at,
      daysSinceLast: c.days_since_last ?? null,
      cyclePercent: c.cycle_percent ?? null,
      isStaple: Boolean(c.is_staple),
      isActive: Boolean(c.is_active),
    });

    if (activeTab === 'popular') return frequentlyAdded.map((c) => mapCatalog(c, 'pop'));
    if (activeTab === 'suggested') return suggested.map((c) => mapCatalog(c, 'due'));
    if (activeTab === 'catalog') return catalog.map((c) => mapCatalog(c, 'cat'));

    return history.map((h) => {
      const cat = h.catalog_id ? catalogById.get(h.catalog_id) : undefined;
      return {
        rowKey: `hist:${h.id}`,
        catalogId: h.catalog_id ?? cat?.id,
        normalizedKey: h.normalized_key,
        name: h.name,
        storeId: h.store || h.default_store || stores[0]?.id || 'aldi',
        qty: h.qty,
        timesAdded: h.times_added ?? cat?.times_added ?? 0,
        timesPurchased: h.times_purchased ?? cat?.times_purchased ?? 1,
        avgIntervalDays: h.avg_interval_days ?? cat?.avg_interval_days ?? null,
        lastPurchasedAt: h.purchased_at,
        lastAddedAt: cat?.last_added_at ?? null,
        purchasedAt: h.purchased_at,
        daysSinceLast: h.days_since_last ?? null,
        cyclePercent: null,
        isStaple: Boolean(h.is_staple ?? cat?.is_staple),
        isActive: Boolean(h.is_active ?? cat?.is_active),
      };
    });
  }, [activeTab, frequentlyAdded, suggested, catalog, history, catalogById, stores]);

  const filteredRows = useMemo(() => {
    let list = rawRows;
    if (storeFilter !== 'all') {
      list = list.filter((r) => r.storeId.toLowerCase() === storeFilter.toLowerCase());
    }
    if (activeTab === 'catalog' && staplesOnly) {
      list = list.filter((r) => r.isStaple);
    }
    const q = searchTerm.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          getStoreDisplay(r.storeId).name.toLowerCase().includes(q)
      );
    }
    return list;
  }, [rawRows, storeFilter, staplesOnly, activeTab, searchTerm]);

  const sortedRows = useMemo(() => {
    if (!sortField || !sortDirection) return filteredRows;
    const factor = sortDirection === 'asc' ? 1 : -1;
    return [...filteredRows].sort((a, b) => {
      if (sortField === 'name') {
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * factor;
      }
      if (sortField === 'store') {
        return a.storeId.toLowerCase().localeCompare(b.storeId.toLowerCase()) * factor;
      }
      if (sortField === 'staple') {
        return ((a.isStaple ? 1 : 0) - (b.isStaple ? 1 : 0)) * factor;
      }
      return 0;
    });
  }, [filteredRows, sortField, sortDirection]);

  const selectableRows = useMemo(() => {
    if (activeTab === 'catalog') return sortedRows;
    return sortedRows.filter((r) => !r.isActive);
  }, [activeTab, sortedRows]);

  const allSelected =
    selectableRows.length > 0 && selectableRows.every((r) => selectedKeys.has(r.rowKey));

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      const next = new Set(selectedKeys);
      selectableRows.forEach((r) => next.add(r.rowKey));
      setSelectedKeys(next);
    }
  };

  const handleToggleRow = (row: UnifiedRow) => {
    if (activeTab !== 'catalog' && row.isActive) return;
    const next = new Set(selectedKeys);
    if (next.has(row.rowKey)) {
      next.delete(row.rowKey);
    } else {
      next.add(row.rowKey);
    }
    setSelectedKeys(next);
  };

  const handleBatchAddSelected = async () => {
    const picked = selectableRows.filter((r) => selectedKeys.has(r.rowKey));
    if (picked.length === 0) return;
    setIsSubmitting(true);
    try {
      const ok = await onBatchAddItems(
        picked.map((r) => ({ name: r.name, store: r.storeId, qty: r.qty }))
      );
      if (ok !== false) {
        setSelectedKeys(new Set());
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStaple = async (row: UnifiedRow) => {
    if (!row.catalogId) return;
    try {
      await apiPost('shopping/catalog/toggle_staple', { id: row.catalogId });
      showToast(
        `${row.isStaple ? 'Removed' : 'Marked'} "${row.name}" ${row.isStaple ? 'from' : 'as'} pantry staple`,
        { type: 'success' }
      );
      await refresh();
    } catch (err: any) {
      showToast(err?.message || 'Failed to update staple status', { type: 'error' });
    }
  };

  const handleDeleteSelected = async () => {
    const ids = sortedRows
      .filter((r) => selectedKeys.has(r.rowKey) && r.catalogId)
      .map((r) => r.catalogId as number);
    if (ids.length === 0) return;
    const count = ids.length;
    const ok = await confirm({
      title: `Delete ${count} item${count > 1 ? 's' : ''}?`,
      message: `Permanently delete ${count} item${count > 1 ? 's' : ''} from the shopping catalog? They will not appear in suggestions or history.`,
      confirmText: 'Delete Permanently',
      danger: true,
    });
    if (!ok) return;

    try {
      setIsSubmitting(true);
      await apiPost('shopping/catalog/delete', { ids });
      showToast(`Deleted ${count} item${count > 1 ? 's' : ''} from catalog`);
      setSelectedKeys(new Set());
      await refresh();
      onClose();
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete items', { type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const tabs: Array<{ id: ShoppingIntelTab; label: string; icon: string; count: number }> = [
    { id: 'popular', label: 'Popular', icon: 'fas fa-star', count: frequentlyAdded.length },
    { id: 'suggested', label: 'Restock', icon: 'fas fa-lightbulb', count: suggested.length },
    { id: 'history', label: 'History', icon: 'fas fa-clock-rotate-left', count: history.length },
    { id: 'catalog', label: 'Catalog', icon: 'fas fa-boxes-stacked', count: catalog.length },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Smart Shopping Hub"
      icon="fas fa-cart-shopping"
      maxWidth={820}
      className="shopping-intel-modal"
      footer={
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 10 }}>
          <span style={{ fontSize: '0.84rem', color: 'rgba(255,255,255,0.6)' }}>
            {selectedKeys.size > 0
              ? `${selectedKeys.size} item${selectedKeys.size === 1 ? '' : 's'} selected`
              : `${sortedRows.length} item${sortedRows.length === 1 ? '' : 's'}`}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button variant="ghost" onClick={onClose}>
              Done
            </Button>
            {activeTab === 'catalog' ? (
              <Button
                variant="danger"
                icon="fas fa-trash"
                disabled={selectedKeys.size === 0 || isSubmitting}
                isLoading={isSubmitting}
                onClick={handleDeleteSelected}
              >
                Delete Selected ({selectedKeys.size})
              </Button>
            ) : (
              <Button
                variant="primary"
                icon="fas fa-plus"
                disabled={selectedKeys.size === 0 || isSubmitting}
                isLoading={isSubmitting}
                onClick={handleBatchAddSelected}
              >
                Add Selected ({selectedKeys.size})
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: '1 1 auto', minHeight: 0 }}>
        {/* Unified 4-Tab Bar */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: 6,
            padding: 4,
            borderRadius: 12,
            background: 'rgba(0, 0, 0, 0.35)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            flexShrink: 0,
          }}
        >
          {tabs.map((t) => {
            const isCurrent = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => handleSwitchTab(t.id)}
                data-shopping-tab={t.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '7px 10px',
                  borderRadius: 9,
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '0.84rem',
                  fontWeight: isCurrent ? 700 : 500,
                  background: isCurrent ? 'var(--color-primary, #3b82f6)' : 'transparent',
                  color: isCurrent ? '#ffffff' : 'rgba(255, 255, 255, 0.7)',
                  transition: 'all 0.15s ease',
                  whiteSpace: 'nowrap',
                }}
              >
                <i className={t.icon} style={{ fontSize: '0.8rem' }} />
                <span>{t.label}</span>
                <span
                  style={{
                    fontSize: '0.72rem',
                    padding: '1px 6px',
                    borderRadius: 999,
                    background: isCurrent ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)',
                    fontWeight: 700,
                  }}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Filter Toolbar: Search + Staples Toggle (Catalog) + Shared StoreSelector + Select All */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
          <SearchInput
            placeholder={`Search ${activeTab}…`}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onClear={() => setSearchTerm('')}
            containerStyle={{ flex: '1 1 180px', minWidth: 160 }}
            style={{ height: 36, fontSize: '0.88rem' }}
          />

          {activeTab === 'catalog' && (
            <div
              style={{
                display: 'inline-flex',
                background: 'rgba(0, 0, 0, 0.4)',
                padding: 3,
                borderRadius: 'var(--radius-md, 8px)',
                border: '1px solid rgba(255, 255, 255, 0.12)',
                gap: 3,
              }}
            >
              <button
                type="button"
                onClick={() => setStaplesOnly(false)}
                style={{
                  border: 'none',
                  background: !staplesOnly ? 'var(--color-primary, #3b82f6)' : 'transparent',
                  color: !staplesOnly ? '#ffffff' : 'rgba(255, 255, 255, 0.65)',
                  padding: '4px 10px',
                  borderRadius: 6,
                  fontSize: '0.78rem',
                  fontWeight: !staplesOnly ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setStaplesOnly(true)}
                style={{
                  border: 'none',
                  background: staplesOnly ? 'var(--color-primary, #3b82f6)' : 'transparent',
                  color: staplesOnly ? '#ffffff' : 'rgba(255, 255, 255, 0.65)',
                  padding: '4px 10px',
                  borderRadius: 6,
                  fontSize: '0.78rem',
                  fontWeight: staplesOnly ? 600 : 500,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <span>⭐</span> Staples
              </button>
            </div>
          )}

          <StoreSelector
            stores={stores}
            includeAllOption
            value={storeFilter}
            onChange={setStoreFilter}
            onAddNewStore={onAddNewStore}
            height={36}
            style={{ width: 175, flex: '0 0 auto' }}
            ariaLabel="Filter by store"
          />

          <Button
            size="sm"
            variant="secondary"
            onClick={handleToggleSelectAll}
            disabled={selectableRows.length === 0}
            style={{ height: 36, fontSize: '0.8rem', whiteSpace: 'nowrap' }}
          >
            {allSelected ? 'Deselect All' : 'Select All'}
          </Button>
        </div>

        {/* Compact Tall Table Container with Sticky Grid-Aligned Sortable Headers */}
        <div
          className="shopping-intel-table-scroll"
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            maxHeight: 540,
            overflowY: 'auto',
            borderRadius: 'var(--radius-md, 8px)',
            border: '1px solid rgba(255,255,255,0.1)',
            background: 'rgba(0,0,0,0.25)',
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: TABLE_GRID_COLUMNS,
              alignItems: 'center',
              gap: 10,
              padding: '7px 10px',
              background: 'rgba(15, 23, 42, 0.96)',
              borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
              position: 'sticky',
              top: 0,
              zIndex: 2,
              fontSize: '0.72rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.05em',
              color: 'rgba(255, 255, 255, 0.55)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
              <input
                type="checkbox"
                checked={allSelected}
                onChange={handleToggleSelectAll}
                disabled={selectableRows.length === 0}
                style={{ width: 15, height: 15, cursor: 'pointer', accentColor: '#3b82f6', flexShrink: 0 }}
                title={allSelected ? 'Deselect All' : 'Select All'}
              />
              <button
                type="button"
                onClick={() => handleSort('name')}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: sortField === 'name' ? '#60a5fa' : 'inherit',
                  fontSize: 'inherit',
                  fontWeight: 'inherit',
                  letterSpacing: 'inherit',
                  textTransform: 'inherit',
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span>Item Name &amp; History</span>
                <i
                  className={
                    sortField === 'name'
                      ? sortDirection === 'asc'
                        ? 'fas fa-sort-up'
                        : 'fas fa-sort-down'
                      : 'fas fa-sort'
                  }
                  style={{ opacity: sortField === 'name' ? 1 : 0.4 }}
                />
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleSort('staple')}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: sortField === 'staple' ? '#60a5fa' : 'inherit',
                fontSize: 'inherit',
                fontWeight: 'inherit',
                letterSpacing: 'inherit',
                textTransform: 'inherit',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                width: '100%',
              }}
              title="Sort by pantry staple status"
            >
              <span>Staple</span>
              <i
                className={
                  sortField === 'staple'
                    ? sortDirection === 'asc'
                      ? 'fas fa-sort-up'
                      : 'fas fa-sort-down'
                    : 'fas fa-sort'
                }
                style={{ opacity: sortField === 'staple' ? 1 : 0.4 }}
              />
            </button>

            <button
              type="button"
              onClick={() => handleSort('store')}
              style={{
                background: 'none',
                border: 'none',
                padding: 0,
                color: sortField === 'store' ? '#60a5fa' : 'inherit',
                fontSize: 'inherit',
                fontWeight: 'inherit',
                letterSpacing: 'inherit',
                textTransform: 'inherit',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 5,
                width: '100%',
              }}
              title="Sort by store"
            >
              <span>Store</span>
              <i
                className={
                  sortField === 'store'
                    ? sortDirection === 'asc'
                      ? 'fas fa-sort-up'
                      : 'fas fa-sort-down'
                    : 'fas fa-sort'
                }
                style={{ opacity: sortField === 'store' ? 1 : 0.4 }}
              />
            </button>
          </div>

          {sortedRows.length === 0 ? (
            <div style={{ padding: 28, textAlign: 'center', opacity: 0.55, fontSize: '0.88rem' }}>
              {searchTerm || storeFilter !== 'all' || staplesOnly
                ? 'No items matched your filters.'
                : activeTab === 'suggested'
                  ? 'Everything looks stocked right now!'
                  : activeTab === 'popular'
                    ? 'No repeat purchases yet — items appear here after you buy them 2+ times.'
                    : activeTab === 'history'
                      ? 'No archived purchase history yet.'
                      : 'Catalog is currently empty.'}
            </div>
          ) : (
            sortedRows.map((row) => {
              const isSelected = selectedKeys.has(row.rowKey);
              const storeInfo = getStoreDisplay(row.storeId);
              const lastDateLabel = formatShortDate(row.purchasedAt || row.lastPurchasedAt || row.lastAddedAt);
              const rowDisabledSelection = activeTab !== 'catalog' && row.isActive;

              return (
                <div
                  key={row.rowKey}
                  onClick={() => handleToggleRow(row)}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: TABLE_GRID_COLUMNS,
                    alignItems: 'center',
                    gap: 10,
                    padding: '6px 10px',
                    borderBottom: '1px solid rgba(255,255,255,0.06)',
                    background: isSelected ? 'rgba(59, 130, 246, 0.14)' : 'transparent',
                    cursor: rowDisabledSelection ? 'default' : 'pointer',
                    transition: 'background 0.12s ease',
                  }}
                >
                  {/* Column 1: Checkbox (checked & disabled when already in list) + Name + Compact Stats */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                    <input
                      type="checkbox"
                      checked={rowDisabledSelection ? true : isSelected}
                      disabled={rowDisabledSelection}
                      onChange={() => handleToggleRow(row)}
                      onClick={(e) => e.stopPropagation()}
                      title={rowDisabledSelection ? 'Already on your shopping list' : undefined}
                      style={{
                        width: 15,
                        height: 15,
                        cursor: rowDisabledSelection ? 'not-allowed' : 'pointer',
                        accentColor: '#3b82f6',
                        flexShrink: 0,
                        opacity: rowDisabledSelection ? 0.55 : 1,
                      }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: '0.88rem',
                            fontWeight: 600,
                            color: rowDisabledSelection ? 'rgba(248, 250, 252, 0.72)' : '#f8fafc',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {row.name}
                        </span>
                        {row.qty && row.qty !== '1' && (
                          <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 600 }}>
                            ({row.qty}×)
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: '0.72rem',
                          color: 'rgba(255,255,255,0.48)',
                          display: 'flex',
                          gap: 8,
                          flexWrap: 'wrap',
                          marginTop: 1,
                          lineHeight: 1.25,
                        }}
                      >
                        <span>Added: {row.timesAdded}×</span>
                        <span>Bought: {row.timesPurchased}×</span>
                        {row.avgIntervalDays ? (
                          <span style={{ color: '#93c5fd' }}>Every ~{Math.round(row.avgIntervalDays)}d</span>
                        ) : (
                          <span style={{ opacity: 0.45 }}>No cycle yet</span>
                        )}
                        {lastDateLabel && (
                          <span>
                            {row.purchasedAt || row.lastPurchasedAt ? 'Last:' : 'Added:'} {lastDateLabel}
                            {row.daysSinceLast !== null && row.daysSinceLast !== undefined
                              ? ` (${row.daysSinceLast}d ago)`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Column 2: Aligned Staple Pill / Star Button */}
                  <div
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {row.catalogId ? (
                      row.isStaple ? (
                        <button
                          type="button"
                          onClick={() => handleToggleStaple(row)}
                          title="Pantry staple — click to remove staple status"
                          style={{
                            ...UNIFORM_PILL_STYLE,
                            border: '1px solid rgba(245, 158, 11, 0.45)',
                            background: 'rgba(245, 158, 11, 0.18)',
                            color: '#fcd34d',
                            cursor: 'pointer',
                          }}
                        >
                          <i className="fas fa-star" style={{ color: '#fbbf24' }} />
                          <span>Staple</span>
                        </button>
                      ) : (
                        <IconButton
                          size="sm"
                          variant="ghost"
                          icon="far fa-star"
                          title="Mark as pantry staple"
                          aria-label={`Mark "${row.name}" as pantry staple`}
                          onClick={() => handleToggleStaple(row)}
                          style={{ color: 'rgba(148, 163, 184, 0.55)', height: 26, width: 26 }}
                        />
                      )
                    ) : null}
                  </div>

                  {/* Column 3: Aligned Store Pill */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 0 }}>
                    <Badge
                      variant="neutral"
                      style={{
                        ...UNIFORM_PILL_STYLE,
                        width: '100%',
                        maxWidth: 132,
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', width: 14, height: 14, flexShrink: 0 }}>
                        {renderStoreIcon(storeInfo.icon)}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{storeInfo.name}</span>
                    </Badge>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
};

export default ShoppingIntelligenceModal;
