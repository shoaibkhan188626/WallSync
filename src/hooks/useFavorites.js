import { useContext } from 'react';
import { FavoritesContext } from '../app/providers/FavoritesProvider';

export function useFavorites() {
  const context = useContext(FavoritesContext);

  if (!context) {
    throw new Error('useFavorites must be used withing a FavoritesProvider');
  }
  return context;
}
