/**
 * API Repository
 * Replaces localStorage with real API calls to the backend
 */

import { ReportEditSession } from './report-edit-session';
import { apiClient } from './api-client';
import { flushAdditionalPhotoSaves, saveReportAfterPhotos } from './additional-photo-saves';
import { API_BASE_URL } from './api-config';
import { PropertyData, ValuationReportData, DEFAULT_PROPERTY_FORM } from '@/types/property-valuation';

const editSessions = new Map<string, ReportEditSession>();
async function saveReportChanges(id: string, data: ValuationReportData) {
  // reliably persist full report data directly to mongodb via put
  const backendData = transformValuationReportToBackend(data);
  await apiClient.put(`/valuation-reports/${id}`, backendData);
}

// PropertyBundle is now just a single ValuationReportData since property data is included
export interface PropertyBundle {
  property: ValuationReportData & { _id?: string; id?: string };
  valuationReports: Array<ValuationReportData & { _id?: string; id?: string }>;
}

interface ApiPropertyResponse {
  property: any;
  valuationReports: any[];
  valuationReportsCount: number;
}

interface ApiPropertiesListResponse {
  properties: any[];
  count: number;
}

interface ApiValuationReportsResponse {
  reports: any[];
  count: number;
  total_count?: number;
}

interface ApiValuationReportResponse {
  // Single valuation report response
  [key: string]: any;
}

interface ApiCreatePropertyResponse {
  message: string;
  propertyId: string;
}

interface ApiCreateReportResponse {
  message: string;
  reportId: string;
}

interface PropertyCardData {
  id: string;
  address: string;
  rpDataId?: string;
  createdAt?: string;
  updatedAt?: string;
  valuationReportsCount?: number;
}

/**
 * Transform backend valuation report to frontend format (now includes property data)
 */
function extractDateOnly(value: string): string {
  // If the value is already YYYY-MM-DD, return as-is
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  // If it's an ISO datetime string (e.g. "2026-08-21T00:00:00" or "2026-08-21T00:00:00Z" or
  // "2026-08-21T00:00:00+00:00"), extract the date portion directly to avoid timezone shifts.
  // NOTE: naive datetime strings (no Z/offset) are parsed as LOCAL time by `new Date()`,
  // which causes a -1 day shift in timezones ahead of UTC (e.g. AEST +10:00).
  const isoMatch = value.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoMatch) {
    return isoMatch[1];
  }
  // For other formats (e.g. "Thu, 21 Aug 2026 00:00:00 GMT"), parse as Date but
  // use UTC methods to extract the date to avoid local timezone interference
  const date = new Date(value);
  if (!isNaN(date.getTime())) {
    const yyyy = date.getUTCFullYear();
    const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(date.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  // If all else fails, return the original value
  return value;
}

function transformValuationReport(backendReport: any): ValuationReportData {
  // Convert date fields to YYYY-MM-DD format for date inputs
  const valuationDetails = backendReport.valuationDetails || {};
  const dateFields = ['valuationDate', 'inspectionDate', 'conversionDate', 'deadlineDate', 'dateIssued'];
  dateFields.forEach(field => {
    if (valuationDetails[field]) {
      try {
        valuationDetails[field] = extractDateOnly(valuationDetails[field]);
      } catch (e) {
        console.error(`Failed to convert ${field}:`, e);
      }
    }
  });

  // Convert dates in comparables
  const convertComparableDate = (comparable: any) => {
    if (comparable.saleLeaseDate) {
      try {
        comparable.saleLeaseDate = extractDateOnly(comparable.saleLeaseDate);
      } catch (e) {
        console.error('Failed to convert saleLeaseDate:', e);
      }
    }
    return comparable;
  };

  const comparables = backendReport.comparables || { sales: [], rentals: [] };
  if (comparables.sales) {
    comparables.sales = comparables.sales.map(convertComparableDate);
  }
  if (comparables.rentals) {
    comparables.rentals = comparables.rentals.map(convertComparableDate);
  }

  return {
    id: backendReport._id || backendReport.id,
    address: backendReport.address || {},
    rpDataId: backendReport.rpDataId || '',
    rpData: backendReport.rpData || { localityId: undefined },
    allianceId: backendReport.allianceId,
    fileNumber: backendReport.fileNumber,
    primaryContact: backendReport.primaryContact || {
      firstName: '',
      lastName: '',
      phone: '',
      phone2: '',
      email: '',
      email2: '',
      owners: backendReport.owners || []
    },
    propertyDetails: backendReport.propertyDetails || {},
    locationDetails: backendReport.locationDetails || {},
    propertyDescriptors: backendReport.propertyDescriptors || {},
    ancillaryImprovements: {
      ...backendReport.ancillaryImprovements,
      otherItemsText: Array.isArray(backendReport.ancillaryImprovements?.otherItems)
        ? backendReport.ancillaryImprovements.otherItems.join('\n')
        : '',
    },
    generalComments: backendReport.generalComments || {},
    valuationDetails,
    referralDetails: backendReport.referralDetails || {},
    invoiceDetails: backendReport.invoiceDetails || {},
    photos: backendReport.photos || [],
    additionalPhotos: backendReport.additionalPhotos || [],
    additionalPhotosType: backendReport.additionalPhotosType || '',
    floorPlans: backendReport.floorPlans || [],
    titleSearch: backendReport.titleSearch || [],
    comparables,
    createdAt: backendReport.createdAt,
    updatedAt: backendReport.updatedAt,
  };
}


/**
 * Transform frontend valuation report to backend format (now includes property data)
 */
function transformValuationReportToBackend(report: ValuationReportData): any {
  // Convert otherItemsText to otherItems array
  const ancillaryImprovements = report.ancillaryImprovements ? {
    ...report.ancillaryImprovements,
    otherItems: report.ancillaryImprovements.otherItemsText
      ? report.ancillaryImprovements.otherItemsText.split('\n').map(item => item.trim()).filter(Boolean)
      : (report.ancillaryImprovements.otherItems ?? []),
  } : undefined;

  // Remove otherItemsText from the backend payload
  if (ancillaryImprovements) {
    delete (ancillaryImprovements as any).otherItemsText;
  }

  // Scrub client-only fields from comparables before sending to backend
  const scrubComparables = (comparables: any | undefined) => {
    if (!comparables) return comparables;
    const scrubItem = (item: any) => {
      if (!item || typeof item !== 'object') return item;
      const { tempPhoto, ...rest } = item;
      return rest;
    };
    return {
      sales: Array.isArray(comparables.sales) ? comparables.sales.map(scrubItem) : comparables.sales,
      rentals: Array.isArray(comparables.rentals) ? comparables.rentals.map(scrubItem) : comparables.rentals,
    };
  };

  return {
    address: report.address,
    rpDataId: report.rpDataId,
    rpData: report.rpData,
    fileNumber: report.fileNumber,
    allianceId: report.allianceId,
    primaryContact: report.primaryContact,
    propertyDetails: report.propertyDetails,
    locationDetails: report.locationDetails,
    propertyDescriptors: report.propertyDescriptors,
    ancillaryImprovements,
    generalComments: report.generalComments,
    valuationDetails: report.valuationDetails,
    referralDetails: report.referralDetails,
    invoiceDetails: report.invoiceDetails,
    photos: report.photos,
    additionalPhotos: report.additionalPhotos,
    additionalPhotosType: report.additionalPhotosType,
    floorPlans: report.floorPlans,
    titleSearch: report.titleSearch,
    comparables: scrubComparables(report.comparables),
  };
}


export const apiRepository = {
  /**
   * Get valuation reports with pagination and search
   */
  async listPropertyBundles(page: number = 1, limit: number = 24, search: string = '', signal?: AbortSignal): Promise<{ bundles: PropertyBundle[], totalCount: number }> {
    try {
      const response = await apiClient.get<ApiValuationReportsResponse>(`/valuation-reports/?page=${page}&limit=${limit}&search=${encodeURIComponent(search)}`, signal);

      return {
        bundles: response.reports.map(report => ({
          property: transformValuationReport(report),
          valuationReports: [], 
        })),
        totalCount: response.total_count || 0
      };
    } catch (error) {
      if (!signal?.aborted) console.error('Failed to list valuation reports:', error);
      throw error;
    }
  },

  /**
   * Get a single valuation report (now includes property data directly)
   */
  async getPropertyBundle(propertyId: string): Promise<PropertyBundle | null> {
    try {
      const report = await this.getValuationReport(propertyId);
      if (!report) return null;

      return {
        property: report,
        valuationReports: [report], // Single report now
      };
    } catch (error) {
      console.error('Failed to get valuation report:', error);
      return null;
    }
  },

  /**
   * Get property valuation data (now just a single valuation report with property data)
   * This is used for editing a specific valuation report
   */
  async getPropertyValuation(propertyId: string): Promise<{
    property: ValuationReportData;
    valuationReport: ValuationReportData;
    hasValuationReport: boolean;
  } | null> {
    try {
      const report = await this.getValuationReport(propertyId);
      if (!report) return null;

      const property = report;
      const hasValuationReport = true; // Always true since we're getting a valuation report

      // For the unified structure, property and valuationReport are the same
      const valuationReport = report;

      return {
        property,
        valuationReport,
        hasValuationReport,
      };
    } catch (error) {
      console.error('Failed to get property valuation:', error);
      return null;
    }
  },

  /**
   * Get a specific valuation report
   */
  async getValuationReport(reportId: string): Promise<ValuationReportData | null> {
    try {
      const response = await apiClient.get<{ report: any; fieldVersions: Record<string, string> }>(`/valuation-reports/${reportId}`);
      const report = transformValuationReport(response.report);
      if (!editSessions.has(reportId) && editSessions.size >= 16) {
        editSessions.delete(editSessions.keys().next().value!);
      }
      editSessions.set(reportId, new ReportEditSession(transformValuationReportToBackend(report), response.fieldVersions));
      return report;
    } catch (error) {
      console.error('Failed to get valuation report:', error);
      return null;
    }
  },

  /**
   * Create a new property (now creates a valuation report with property data)
   */
  async createProperty(propertyData?: ValuationReportData): Promise<{ propertyId: string }> {
    try {
      const dataToSend = propertyData
        ? transformValuationReportToBackend(propertyData)
        : transformValuationReportToBackend(DEFAULT_PROPERTY_FORM);
      const response = await apiClient.post<ApiCreateReportResponse>('/valuation-reports/', dataToSend);
      return { propertyId: response.reportId };
    } catch (error) {
      console.error('Failed to create property:', error);
      throw error;
    }
  },

  /**
   * Update valuation report (now includes property data directly)
   */
  async updateProperty(propertyId: string, propertyData: ValuationReportData): Promise<void> {
    try {
      await saveReportAfterPhotos(propertyId, propertyData, async latest => {
        await saveReportChanges(propertyId, latest);
      });
    } catch (error) {
      console.error('Failed to update valuation report:', error);
      throw error;
    }
  },

  /**
   * Delete valuation report (Soft delete)
   */
  async deleteProperty(propertyId: string): Promise<void> {
    try {
      await apiClient.delete(`/valuation-reports/${propertyId}`);
    } catch (error) {
      console.error('Failed to soft delete valuation report:', error);
      throw error;
    }
  },

  /**
   * Get all trashed valuation reports
   */
  async getTrashedProperties(): Promise<{ property: any }[]> {
    try {
      const response = await apiClient.get<ApiValuationReportsResponse>('/valuation-reports/trashed');
      if (response && response.reports) {
        return response.reports.map((report: any) => ({
          property: transformValuationReport(report)
        }));
      }
      return [];
    } catch (error) {
      console.error('Failed to fetch trashed properties:', error);
      return [];
    }
  },

  /**
   * Restore a soft-deleted valuation report
   */
  async restoreProperty(propertyId: string): Promise<void> {
    try {
      await apiClient.post(`/valuation-reports/${propertyId}/restore`);
    } catch (error) {
      console.error('Failed to restore valuation report:', error);
      throw error;
    }
  },

  /**
   * Permanently delete valuation report
   */
  async hardDeleteProperty(propertyId: string): Promise<void> {
    try {
      await apiClient.delete(`/valuation-reports/${propertyId}/hard`);
    } catch (error) {
      console.error('Failed to hard delete valuation report:', error);
      throw error;
    }
  },


  /**
   * Get the next incremented file number for a given logo type
   */
  async getNextFileNumber(logoType: string): Promise<{ logoType: string; lastFileNumber: string | null; nextFileNumber: string }> {
    try {
      const response = await apiClient.get<{ logoType: string; lastFileNumber: string | null; nextFileNumber: string }>(
        `/valuation-reports/next-file-number?logoType=${encodeURIComponent(logoType)}`
      );
      return response;
    } catch (error) {
      console.error('Failed to get next file number:', error);
      const prefix = logoType.toUpperCase() === 'CPV' ? 'CPV' : 'PV';
      const fallback = logoType.toUpperCase() === 'CPV' ? 'CPV1490' : (logoType.toUpperCase() === 'TAMN' ? 'PV020181' : 'PV020962');
      return { logoType, lastFileNumber: null, nextFileNumber: fallback };
    }
  },

  /**
   * Create a new valuation report (now creates a complete valuation report with property data)
   */
  async createValuationReport(
    initialData?: { valuationType?: string; valuationDate?: string; address?: any; logoType?: string; fileNumber?: string }
  ): Promise<{ reportId: string }> {
    try {
      const payload: any = {
        ...DEFAULT_PROPERTY_FORM,
        address: initialData?.address || DEFAULT_PROPERTY_FORM.address
      };

      // If initial data is provided, set it in valuationDetails
      if (initialData) {
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const valDatePart = initialData.valuationDate ? String(initialData.valuationDate).split('T')[0] : '';
        payload.valuationDetails = {
          ...DEFAULT_PROPERTY_FORM.valuationDetails,
          valuationType: initialData.valuationType,
          logoType: initialData.logoType || DEFAULT_PROPERTY_FORM.valuationDetails?.logoType || 'AAP',
          // Send date string directly
          valuationDate: initialData.valuationDate || undefined,
          currentDayValuation: valDatePart === todayStr,
        };
        if (initialData.fileNumber) {
          payload.fileNumber = initialData.fileNumber.trim();
        }
      }

      const response = await apiClient.post<ApiCreateReportResponse>(
        `/valuation-reports/`,
        payload
      );
      return { reportId: response.reportId };
    } catch (error) {
      console.error('Failed to create valuation report:', error);
      throw error;
    }
  },

  /**
   * Update a valuation report
   */
  async updateValuationReport(reportId: string, data: ValuationReportData): Promise<void> {
    try {
      await saveReportAfterPhotos(reportId, data, async latest => {
        await saveReportChanges(reportId, latest);
      });
    } catch (error) {
      console.error('Failed to update valuation report:', error);
      throw error;
    }
  },

  /**
   * Delete a valuation report
   */
  async deleteValuationReport(reportId: string): Promise<void> {
    try {
      await apiClient.delete(`/valuation-reports/${reportId}`);
    } catch (error) {
      console.error('Failed to delete valuation report:', error);
      throw error;
    }
  },

  /**
   * Duplicate a valuation report
   */
  async duplicateProperty(reportId: string, copies: number = 1): Promise<{ message: string; reportIds: string[] }> {
    try {
      const response = await apiClient.post<{ message: string; reportIds: string[] }>(
        `/valuation-reports/${reportId}/duplicate`,
        { copies }
      );
      return response;
    } catch (error) {
      console.error('Failed to duplicate valuation report:', error);
      throw error;
    }
  },

  /**
   * Save property valuation (now just updates the valuation report with property data)
   * This is a convenience method for forms that edit both
   */
  async savePropertyValuation(propertyId: string, data: ValuationReportData): Promise<void> {
    try {
      // Update the valuation report (which now includes property data)
      await this.updateProperty(propertyId, data);
    } catch (error) {
      console.error('Failed to save property valuation:', error);
      throw error;
    }
  },

  /**
   * Health check
   */
  async healthCheck(): Promise<boolean> {
    try {
      await apiClient.healthCheck();
      return true;
    } catch (error) {
      console.error('Health check failed:', error);
      return false;
    }
  },

  /**
   * Photo upload methods - now using S3 direct upload
   */
  async uploadPhotos(reportId: string, files: FileList, photoType: string): Promise<{ uploadedUrls: string[] }> {
    try {
      // Import S3 upload function dynamically to avoid circular imports
      const { uploadMultipleFilesToS3 } = await import('./s3-upload');

      const { successful, failed } = await uploadMultipleFilesToS3(reportId, files);

      if (failed.length > 0) {
        throw new Error(`Failed to upload ${failed.length} files: ${failed.map(f => f.error).join(', ')}`);
      }

      return {
        uploadedUrls: successful.map(result => result.s3Url!).filter(Boolean)
      };
    } catch (error) {
      console.error('Failed to upload photos:', error);
      throw error;
    }
  },

  async deletePhoto(reportId: string, photoUrl: string, photoType: string): Promise<void> {
    try {
      const response = await fetch(`${API_BASE_URL}/photos/delete/${reportId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ photoUrl, photoType }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Delete failed');
      }
    } catch (error) {
      console.error('Failed to delete photo:', error);
      throw error;
    }
  },

  async getPhotos(reportId: string): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/photos/list/${reportId}`);
      if (!response.ok) {
        throw new Error('Failed to fetch photos');
      }
      return await response.json();
    } catch (error) {
      console.error('Failed to get photos:', error);
      throw error;
    }
  },

  /**
   * Generate HTML report preview
   */
  async generateReportPreview(reportId: string): Promise<string> {
    try {
      await flushAdditionalPhotoSaves(reportId);
      const response = await fetch(`${API_BASE_URL}/valuation-reports/${reportId}/preview`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to generate report preview' }));
        throw new Error(errorData.error || 'Failed to generate report preview');
      }

      // Return the HTML content directly
      return await response.text();
    } catch (error) {
      console.error('Failed to generate report preview:', error);
      throw error;
    }
  },

  /**
   * Generate PDF report
   */
  async generateReport(reportId: string): Promise<Blob> {
    try {
      await flushAdditionalPhotoSaves(reportId);
      const response = await fetch(`${API_BASE_URL}/valuation-reports/${reportId}/generate`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to generate PDF report' }));
        throw new Error(errorData.error || 'Failed to generate PDF report');
      }

      // Return the PDF blob
      return await response.blob();
    } catch (error) {
      console.error('Failed to generate PDF report:', error);
      throw error;
    }
  },

  /**
   * Generate invoice HTML preview for a valuation report
   */
  async generateInvoicePreview(reportId: string): Promise<string> {
    try {
      await flushAdditionalPhotoSaves(reportId);
      const response = await fetch(`${API_BASE_URL}/valuation-reports/${reportId}/invoice/preview`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to generate invoice preview' }));
        throw new Error(errorData.error || 'Failed to generate invoice preview');
      }

      return await response.text();
    } catch (error) {
      console.error('Failed to generate invoice preview:', error);
      throw error;
    }
  },

  /**
   * Generate invoice PDF for a valuation report
   */
  async generateInvoice(reportId: string): Promise<Blob> {
    try {
      await flushAdditionalPhotoSaves(reportId);
      const response = await fetch(`${API_BASE_URL}/valuation-reports/${reportId}/invoice`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to generate invoice PDF' }));
        throw new Error(errorData.error || 'Failed to generate invoice PDF');
      }

      return await response.blob();
    } catch (error) {
      console.error('Failed to generate invoice PDF:', error);
      throw error;
    }
  },

  async sendInvoice(
    reportId: string,
    payload?: { to?: string; subject?: string; message?: string }
  ): Promise<{ message: string; recipient: string; invoice_number?: string }> {
    try {
      await flushAdditionalPhotoSaves(reportId);
      const response = await fetch(`${API_BASE_URL}/valuation-reports/${reportId}/invoice/send`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to send invoice' }));
        throw new Error(errorData.error || 'Failed to send invoice');
      }
      return await response.json();
    } catch (error) {
      console.error('Failed to send invoice:', error);
      throw error;
    }
  },

  async getInvoiceEmailTemplate(): Promise<{
    subject: string; body: string; sender: string; defaultSender: string;
    isCustom: boolean; variables: { token: string; label: string }[];
    defaultSubject: string; defaultBody: string;
  }> {
    const response = await fetch(`${API_BASE_URL}/settings/invoice-email`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to load template' }));
      throw new Error(errorData.error || 'Failed to load template');
    }
    return await response.json();
  },

  async saveInvoiceEmailTemplate(payload: { subject: string; body: string; sender?: string }): Promise<{
    message: string; subject: string; body: string; sender: string; isCustom: boolean;
  }> {
    const response = await fetch(`${API_BASE_URL}/settings/invoice-email`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to save template' }));
      throw new Error(errorData.error || 'Failed to save template');
    }
    return await response.json();
  },

  async resetInvoiceEmailTemplate(): Promise<{
    subject: string; body: string; sender: string; defaultSender: string; isCustom: boolean;
  }> {
    const response = await fetch(`${API_BASE_URL}/settings/invoice-email/reset`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to reset template' }));
      throw new Error(errorData.error || 'Failed to reset template');
    }
    return await response.json();
  },

  async searchGraphUsers(query: string): Promise<{ users: { name: string; email: string }[]; warning?: string }> {
    const url = `${API_BASE_URL}/settings/graph-users?search=${encodeURIComponent(query || '')}`;
    const response = await fetch(url, { method: 'GET', headers: { 'Content-Type': 'application/json' } });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to load users' }));
      throw new Error(errorData.error || 'Failed to load users');
    }
    return await response.json();
  },

  async previewInvoiceEmailTemplate(payload: { subject: string; body: string }): Promise<{ subject: string; html: string }> {
    const response = await fetch(`${API_BASE_URL}/settings/invoice-email/preview`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to preview template' }));
      throw new Error(errorData.error || 'Failed to preview template');
    }
    return await response.json();
  },

  async sendReport(
    reportId: string,
    payload?: { to?: string; subject?: string; message?: string; recipientType?: 'client' | 'poc' }
  ): Promise<{ message: string; recipient: string; file_number?: string }> {
    try {
      await flushAdditionalPhotoSaves(reportId);
      const response = await fetch(`${API_BASE_URL}/valuation-reports/${reportId}/report/send`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to send report' }));
        throw new Error(errorData.error || 'Failed to send report');
      }
      return await response.json();
    } catch (error) {
      console.error('Failed to send report:', error);
      throw error;
    }
  },

  async getReportEmailTemplate(): Promise<{
    subject: string; body: string; sender: string; defaultSender: string;
    isCustom: boolean; variables: { token: string; label: string }[];
    defaultSubject: string; defaultBody: string;
  }> {
    const response = await fetch(`${API_BASE_URL}/settings/report-email`, {
      method: 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to load template' }));
      throw new Error(errorData.error || 'Failed to load template');
    }
    return await response.json();
  },

  async saveReportEmailTemplate(payload: { subject: string; body: string; sender?: string }): Promise<{
    message: string; subject: string; body: string; sender: string; isCustom: boolean;
  }> {
    const response = await fetch(`${API_BASE_URL}/settings/report-email`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to save template' }));
      throw new Error(errorData.error || 'Failed to save template');
    }
    return await response.json();
  },

  async resetReportEmailTemplate(): Promise<{
    subject: string; body: string; sender: string; defaultSender: string; isCustom: boolean;
  }> {
    const response = await fetch(`${API_BASE_URL}/settings/report-email/reset`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to reset template' }));
      throw new Error(errorData.error || 'Failed to reset template');
    }
    return await response.json();
  },

  async previewReportEmailTemplate(payload: { subject: string; body: string }): Promise<{ subject: string; html: string }> {
    const response = await fetch(`${API_BASE_URL}/settings/report-email/preview`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to preview template' }));
      throw new Error(errorData.error || 'Failed to preview template');
    }
    return await response.json();
  },

  // Alliance API methods
  async getAllianceJobs(page: number = 1, perPage: number = 10): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/alliance/jobs?page=${page}&per_page=${perPage}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to fetch Alliance jobs' }));
        throw new Error(errorData.error || 'Failed to fetch Alliance jobs');
      }

      return await response.json();
    } catch (error) {
      console.error('Failed to fetch Alliance jobs:', error);
      throw error;
    }
  },

  async getAllianceJob(jobId: number): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/alliance/jobs/${jobId}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to fetch Alliance job' }));
        throw new Error(errorData.error || 'Failed to fetch Alliance job');
      }

      return await response.json();
    } catch (error) {
      console.error('Failed to fetch Alliance job:', error);
      throw error;
    }
  },

  async transformAllianceJob(jobId: number): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/alliance/jobs/transform/${jobId}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to transform Alliance job' }));
        throw new Error(errorData.error || 'Failed to transform Alliance job');
      }

      return await response.json();
    } catch (error) {
      console.error('Failed to transform Alliance job:', error);
      throw error;
    }
  },

  async getAllAllianceJobs(maxPages: number = 10): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/alliance/jobs/all?max_pages=${maxPages}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to fetch all Alliance jobs' }));
        throw new Error(errorData.error || 'Failed to fetch all Alliance jobs');
      }

      return await response.json();
    } catch (error) {
      console.error('Failed to fetch all Alliance jobs:', error);
      throw error;
    }
  },

  async checkAllianceHealth(): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/alliance/health`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Alliance service is not responding' }));
        throw new Error(errorData.error || 'Alliance service is not responding');
      }

      return await response.json();
    } catch (error) {
      console.error('Alliance health check failed:', error);
      throw error;
    }
  },

  async importAllianceJob(jobId: number): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/alliance/jobs/import/${jobId}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to import Alliance job' }));
        throw new Error(errorData.error || 'Failed to import Alliance job');
      }

      return await response.json();
    } catch (error) {
      console.error('Failed to import Alliance job:', error);
      throw error;
    }
  },

  // Inspection Reports API methods
  async getInspectionReports(page: number = 1, perPage: number = 20): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/inspection-reports/reports?page=${page}&per_page=${perPage}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to fetch inspection reports' }));
        throw new Error(errorData.error || 'Failed to fetch inspection reports');
      }

      return await response.json();
    } catch (error) {
      console.error('Error fetching inspection reports:', error);
      throw error;
    }
  },

  async deleteInspectionReport(reportId: string): Promise<any> {
    try {
      const response = await fetch(`${API_BASE_URL}/inspection-reports/reports/${reportId}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to delete inspection report' }));
        throw new Error(errorData.error || 'Failed to delete inspection report');
      }

      return await response.json();
    } catch (error) {
      console.error('Error deleting inspection report:', error);
      throw error;
    }
  },
};

export default apiRepository;
