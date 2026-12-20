// Composable for managing claims on gallery images
import type { Claim, ClaimStatus, ClaimWithUser } from '@/lib/annotations-schema'

export interface UseClaimsReturn {
  claims: Ref<ClaimWithUser[]>
  loading: Ref<boolean>
  error: Ref<string | null>
  fetchClaims: () => Promise<ClaimWithUser[]>
  createClaim: (fileId?: number) => Promise<Claim>
  revokeClaim: (fileId?: number) => Promise<void>
  updateClaimStatus: (claimId: number, status: ClaimStatus) => Promise<Claim>
  getClaimStatus: (fileId: number) => ClaimStatus | null
  hasActiveClaim: (fileId: number) => boolean
}

export function useClaims(galleryId: Ref<number>, userId?: Ref<number>): UseClaimsReturn {
  const claims = ref<ClaimWithUser[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function fetchClaims(): Promise<ClaimWithUser[]> {
    loading.value = true
    error.value = null

    try {
      const result = await $fetch<ClaimWithUser[]>(
        `/api/galleries/${galleryId.value}/images/${userId?.value || ''}/claims`
      )
      claims.value = result
      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to fetch claims'
      return []
    } finally {
      loading.value = false
    }
  }

  async function createClaim(targetFileId?: number): Promise<Claim> {
    const target = targetFileId
    if (!target) {
      throw new Error('fileId is required')
    }

    loading.value = true
    error.value = null

    try {
      const result = await $fetch<Claim>(
        `/api/galleries/${galleryId.value}/images/${target}/claims`,
        { method: 'POST', body: { fileId: target } }
      )
      claims.value.push(result)
      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to create claim'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function revokeClaim(targetFileId?: number): Promise<void> {
    if (!targetFileId) {
      throw new Error('fileId is required')
    }

    loading.value = true
    error.value = null

    try {
      await $fetch(
        `/api/galleries/${galleryId.value}/images/${targetFileId}/claims`,
        { method: 'DELETE', body: { fileId: targetFileId } }
      )
      // Remove the claim from local state
      claims.value = claims.value.filter(c => c.fileId !== targetFileId)
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to revoke claim'
      throw err
    } finally {
      loading.value = false
    }
  }

  async function updateClaimStatus(claimId: number, status: ClaimStatus): Promise<Claim> {
    loading.value = true
    error.value = null

    try {
      const result = await $fetch<Claim>(
        `/api/claims/${claimId}/status`,
        { method: 'PUT', body: { status } }
      )

      // Update local state
      const index = claims.value.findIndex(c => c.id === claimId)
      if (index !== -1) {
        claims.value[index] = result
      }

      return result
    } catch (err: any) {
      error.value = err.statusMessage || 'Failed to update claim status'
      throw err
    } finally {
      loading.value = false
    }
  }

  function getClaimStatus(fileId: number): ClaimStatus | null {
    const claim = claims.value.find(c => c.fileId === fileId)
    return claim?.status || null
  }

  function hasActiveClaim(fileId: number): boolean {
    return claims.value.some(c => 
      c.fileId === fileId && 
      (c.status === 'pending' || c.status === 'claimed')
    )
  }

  return {
    claims,
    loading,
    error,
    fetchClaims,
    createClaim,
    revokeClaim,
    updateClaimStatus,
    getClaimStatus,
    hasActiveClaim,
  }
}
