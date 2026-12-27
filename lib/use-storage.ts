"use client";

import { useEffect, useState } from "react";
import type { Storage, StorageStatus } from "./storage/types";

export function useStorageStatus(storage: Storage): StorageStatus {
  const [status, setStatus] = useState(() => storage.status());
  useEffect(() => {
    setStatus(storage.status());
    return storage.subscribe(setStatus);
  }, [storage]);
  return status;
}
