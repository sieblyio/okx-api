export type GlpProgram = 'SPOT' | 'PERP' | 'FUT_NTO';

export interface GetGlpHistoricalPerformanceRequest {
  program: GlpProgram;
  begin?: string;
  end?: string;
  limit?: string;
}

/**
 * Product and trading-side identifier.
 * `14` SPOT MAKER, `15` FUT_NTO MAKER, `16` PERP MAKER,
 * `17` SPOT TAKER, `18` FUT_NTO TAKER, `19` PERP TAKER.
 */
export type GlpV2BizId = '14' | '15' | '16' | '17' | '18' | '19';

export interface GetGlpV2AssessmentDetailsRequest {
  bizId: GlpV2BizId;
}

export interface GetGlpV2PerformanceHistoryRequest {
  bizId: GlpV2BizId;
}

export type GlpCInstrumentType = 'SPOT' | 'PERP';

export interface GetGlpCEligibleInstrumentsRequest {
  instType: GlpCInstrumentType;
  /** Page number, starting from 1. */
  page: number;
  /** Number of results per page, maximum 100. */
  pageSize: number;
  /** 1: All eligible instruments, 2: Registered, 3: Open for registration. */
  filterType: 1 | 2 | 3;
  instId?: string;
}

export interface GlpCInstrumentToEnroll {
  instType: GlpCInstrumentType;
  instId: string;
}

export interface EnrollGlpCInstrumentsRequest {
  instsToEnroll: GlpCInstrumentToEnroll[];
}

export interface GetGlpCEnrollmentStatisticsRequest {
  instType: GlpCInstrumentType;
}

export interface GetGlpCMinuteAssessmentRequest {
  /** Use PERP for perpetuals, including X-Perp. */
  instType?: GlpCInstrumentType;
  /** Either instId or instIdCode is required. */
  instId?: string;
  /** Either instId or instIdCode is required. Takes precedence if both are passed. */
  instIdCode?: string;
  /** Inclusive start time, Unix timestamp in milliseconds, within the last 72 hours. */
  beginTs: number;
  /** Inclusive end time, Unix timestamp in milliseconds, not later than request time. */
  endTs: number;
}

export type GetGlpCHourlyInstrumentAssessmentRequest =
  GetGlpCMinuteAssessmentRequest;

export interface GetGlpCHourlyAssessmentSummaryRequest {
  /** Use PERP for perpetuals, including X-Perp. Omit to return both types. */
  instType?: GlpCInstrumentType;
  /** Inclusive start time, Unix timestamp in milliseconds, within the last 72 hours. */
  beginTs: number;
  /** Inclusive end time, not later than request time. May include the current hour. */
  endTs: number;
}
