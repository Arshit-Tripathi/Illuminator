// Type declarations for Chrome Extension APIs used in the app

declare global {
  interface Window {
    __EXTENSION_MODE?: boolean;
  }

  interface ChromeStorageArea {
    get(keys: string | string[] | Record<string, unknown>, callback: (result: Record<string, unknown>) => void): void;
    set(items: Record<string, unknown>, callback?: () => void): void;
    remove(keys: string | string[], callback?: () => void): void;
  }

  interface ChromeCookie {
    name: string;
    value: string;
    domain: string;
  }

  interface ChromeTab {
    id?: number;
    url?: string;
  }

  interface Chrome {
    storage: {
      local: ChromeStorageArea;
    };
    cookies: {
      getAll(details: { domain: string }): Promise<ChromeCookie[]>;
    };
    tabs: {
      create(details: { url: string }): Promise<ChromeTab>;
    };
    runtime: {
      sendMessage(message: unknown): void;
      getURL(path: string): string;
    };
    sidePanel: {
      setPanelBehavior(behavior: { openPanelOnActionClick: boolean }): Promise<void>;
    };
  }

  const chrome: Chrome;
}

export {};
