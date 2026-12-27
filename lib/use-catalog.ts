"use client";

import { useSyncExternalStore } from "react";
import {
  getCatalogState,
  getServerCatalogState,
  subscribeCatalog,
  type CatalogState,
} from "./catalog";

export function useCatalog(): CatalogState {
  return useSyncExternalStore(subscribeCatalog, getCatalogState, getServerCatalogState);
}
