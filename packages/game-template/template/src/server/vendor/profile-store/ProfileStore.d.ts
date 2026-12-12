interface Profile<T> {
  Data: T;
  readonly LastSavedData: T;
  Save(): void;
  readonly OnSessionEnd: { Connect(listener: () => void): void };
  AddUserId(userId: number): void;
  IsActive(): boolean;
  EndSession(): void;
}

interface SessionStore<T> {
  StartSessionAsync(key: string, options?: { Cancel: () => boolean }): Profile<T> | undefined;
}

declare const ProfileStore: {
  New<T>(
    this: void,
    name: string,
    template: T,
  ): SessionStore<T> & { readonly Mock: SessionStore<T> };
};

export = ProfileStore;
