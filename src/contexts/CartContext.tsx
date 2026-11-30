import React, { createContext, useContext, useMemo, useState } from 'react';
import type { CartItem } from '../types/medihome';

interface CartContextValue {
  items: CartItem[];
  addItem: (item: CartItem) => void;
  removeItem: (kind: 'test' | 'package', id: number) => void;
  hasItem: (kind: 'test' | 'package', id: number) => boolean;
  clearCart: () => void;
  subtotal: number;
  requiresFasting: boolean;
  maxFastingHours: number;
}

const CartContext = createContext<CartContextValue | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>([]);

  const addItem = (item: CartItem) => {
    setItems((prev) => {
      if (prev.some((x) => x.kind === item.kind && x.id === item.id)) return prev;
      return [...prev, item];
    });
  };

  const removeItem = (kind: 'test' | 'package', id: number) => {
    setItems((prev) => prev.filter((x) => !(x.kind === kind && x.id === id)));
  };

  const hasItem = (kind: 'test' | 'package', id: number) =>
    items.some((x) => x.kind === kind && x.id === id);

  const clearCart = () => setItems([]);

  const subtotal = useMemo(
    () => items.reduce((sum, item) => sum + item.priceInr, 0),
    [items]
  );

  const requiresFasting = useMemo(
    () => items.some((item) => item.fastingRequired),
    [items]
  );

  const maxFastingHours = useMemo(
    () => items.reduce((max, item) => Math.max(max, item.fastingHours || 0), 0),
    [items]
  );

  return (
    <CartContext.Provider
      value={{
        items,
        addItem,
        removeItem,
        hasItem,
        clearCart,
        subtotal,
        requiresFasting,
        maxFastingHours,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used within CartProvider');
  return ctx;
}
