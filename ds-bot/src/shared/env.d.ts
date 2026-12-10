export declare const LEGACY_ENV: Readonly<Record<string, string>>
export declare function legacyNameOf(name: string): string | undefined
export declare function envValue(name: string, env?: Record<string, string | undefined>): string | undefined
export declare function envValueTrimmed(name: string, env?: Record<string, string | undefined>): string | undefined
