import React, { useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { ShoppingStore } from '../../types';
import { CustomDropdown, CustomDropdownOption } from './CustomDropdown';

export interface StoreSelectorProps {
  stores?: ShoppingStore[];
  value: string;
  onChange: (value: string) => void;
  includeAllOption?: boolean;
  allOptionLabel?: string;
  onAddNewStore?: () => void;
  height?: number | string;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
}

/**
 * Shared household store picker powered by `CustomDropdown` so every view renders
 * store SVG/emoji icons and optional `+ Add store…` consistently.
 */
export const StoreSelector: React.FC<StoreSelectorProps> = ({
  stores: storesProp,
  value,
  onChange,
  includeAllOption = false,
  allOptionLabel = 'All Stores',
  onAddNewStore,
  height = 38,
  className = '',
  style,
  ariaLabel = 'Select store',
  placeholder = 'Select store…',
  disabled = false,
}) => {
  const { data } = useApp();

  const stores: ShoppingStore[] = useMemo(() => {
    if (storesProp) return storesProp;
    return ((data?.shopping?.stores || data?.shopping_list?.stores || []) as ShoppingStore[]);
  }, [storesProp, data?.shopping?.stores, data?.shopping_list?.stores]);

  const options: CustomDropdownOption[] = useMemo(() => {
    const list: CustomDropdownOption[] = [];
    if (includeAllOption) {
      list.push({ value: 'all', label: allOptionLabel, icon: '🏪' });
    }
    stores.forEach((s) => {
      list.push({ value: s.id, label: s.name, icon: s.icon });
    });
    if (onAddNewStore) {
      list.push({ value: '__add_new_store__', label: '+ Add store…', action: true });
    }
    return list;
  }, [stores, includeAllOption, allOptionLabel, onAddNewStore]);

  return (
    <CustomDropdown
      value={value}
      placeholder={placeholder}
      options={options}
      onChange={(val) => {
        if (val === '__add_new_store__') {
          onAddNewStore?.();
          return;
        }
        onChange(val);
      }}
      showFilter={false}
      height={height}
      className={className}
      style={style}
      ariaLabel={ariaLabel}
      disabled={disabled}
    />
  );
};

export default StoreSelector;
