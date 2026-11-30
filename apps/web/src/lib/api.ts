import type {
  AiChatRequestDto,
  AiChatResponse,
  AssetDto,
  AssetUrlResponse,
  AuthProvidersResponse,
  AuthResponse,
  Bridge2DFramesResponse,
  BridgeSnapshotTo2DDto,
  BridgeSnapshotTo2DResponse,
  CommentThreadDto,
  CreateCommentThreadDto,
  CreateExportDto,
  CreateGen3DJobDto,
  CreateInviteDto,
  CreateProjectDto,
  CreateProjectFromTemplateDto,
  CreateRender3DJobDto,
  CreateUploadUrlDto,
  CreateVersionDto,
  CreateWorkspaceDto,
  ExecuteAiToolDto,
  ExecuteAiToolResult,
  ExportJobResponse,
  ForgotPasswordDto,
  Gen3DJobResponse,
  Gen3DProvidersStatus,
  InviteResponse,
  LoginDto,
  MeResponse,
  ProjectDetailResponse,
  ProjectMemberDto,
  ProjectSummary,
  PublicShareResolveResponse,
  RealtimeTicketResponse,
  RegisterDto,
  Render3DJobResponse,
  ReplyCommentDto,
  ResetPasswordDto,
  ResolveCommentDto,
  RestoreVersionBodyDto,
  RestoreVersionResponse,
  ShareLinkDto,
  TemplateSummaryDto,
  UpdateMemberRoleDto,
  UpdateProjectDto,
  UpdateProjectMemberDto,
  UpdateShareLinkDto,
  UpdateWorkspaceDto,
  UploadUrlResponse,
  VersionPreview,
  VersionSummary,
  WorkspaceMemberDto,
  WorkspaceSummary,
} from '@nova/shared';

export interface ApiErrorBody {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

export class NovaApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'NovaApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RequestOptions extends Omit<RequestInit, 'headers'> {
  headers?: Record<string, string>;
  skipAuthRefresh?: boolean;
}

export class NovaApiClient {
  private accessToken: string | null = null;
  private refreshPromise: Promise<string | null> | null = null;
  private readonly baseUrlResolver: () => string;
  private readonly fetchImpl: typeof fetch;
  private onUnauthenticated?: () => void;

  constructor(options?: {
    baseUrl?: string | (() => string);
    fetchImpl?: typeof fetch;
    onUnauthenticated?: () => void;
  }) {
    const base = options?.baseUrl;
    this.baseUrlResolver =
      typeof base === 'function'
        ? base
        : () => base ?? process.env.NEXT_PUBLIC_API_URL ?? '/api/v1';
    this.fetchImpl = options?.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.onUnauthenticated = options?.onUnauthenticated;
  }

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  setOnUnauthenticated(handler: (() => void) | undefined): void {
    this.onUnauthenticated = handler;
  }

  clearSession(): void {
    this.accessToken = null;
  }

  private buildUrl(path: string): string {
    const base = this.baseUrlResolver().replace(/\/+$/, '');
    const suffix = path.startsWith('/') ? path : `/${path}`;
    return `${base}${suffix}`;
  }

  async refreshAccessToken(): Promise<string | null> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      try {
        const res = await this.fetchImpl(this.buildUrl('/auth/refresh'), {
          method: 'POST',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) {
          this.accessToken = null;
          return null;
        }
        const payload = (await res.json()) as { accessToken?: unknown };
        if (typeof payload.accessToken === 'string' && payload.accessToken.length > 0) {
          this.accessToken = payload.accessToken;
          return payload.accessToken;
        }
        this.accessToken = null;
        return null;
      } catch {
        this.accessToken = null;
        return null;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  private async authorizedFetch(
    path: string,
    options: RequestOptions = {},
    defaultAccept = 'application/json',
  ): Promise<Response> {
    const { headers = {}, skipAuthRefresh = false, body, ...rest } = options;

    const runFetch = (token: string | null): Promise<Response> => {
      const mergedHeaders: Record<string, string> = {
        Accept: defaultAccept,
        ...headers,
      };
      if (body !== undefined && !mergedHeaders['Content-Type'] && !(body instanceof FormData)) {
        mergedHeaders['Content-Type'] = 'application/json';
      }
      if (token) {
        mergedHeaders.Authorization = `Bearer ${token}`;
      }
      return this.fetchImpl(this.buildUrl(path), {
        ...rest,
        body,
        headers: mergedHeaders,
        credentials: 'include',
      });
    };

    let didProactiveRefresh = false;
    if (!this.accessToken && !skipAuthRefresh) {
      didProactiveRefresh = true;
      await this.refreshAccessToken();
    }

    let response = await runFetch(this.accessToken);

    if (response.status === 401 && !skipAuthRefresh && !didProactiveRefresh) {
      const nextToken = await this.refreshAccessToken();
      if (nextToken) {
        response = await runFetch(nextToken);
      } else {
        this.onUnauthenticated?.();
      }
    } else if (response.status === 401 && !skipAuthRefresh && didProactiveRefresh) {
      this.onUnauthenticated?.();
    }

    return response;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const response = await this.authorizedFetch(path, options, 'application/json');

    if (!response.ok) {
      let parsed: ApiErrorBody | undefined;
      try {
        parsed = (await response.json()) as ApiErrorBody;
      } catch {
        parsed = undefined;
      }
      const code = parsed?.error?.code ?? `HTTP_${response.status}`;
      const message = parsed?.error?.message ?? `Request failed (${response.status})`;
      throw new NovaApiError(response.status, code, message, parsed?.error?.details);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  async register(dto: RegisterDto): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(dto),
      skipAuthRefresh: true,
    });
    this.accessToken = data.accessToken;
    return data;
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const data = await this.request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(dto),
      skipAuthRefresh: true,
    });
    this.accessToken = data.accessToken;
    return data;
  }

  async logout(): Promise<void> {
    try {
      await this.request<void>('/auth/logout', {
        method: 'POST',
        skipAuthRefresh: true,
      });
    } finally {
      this.accessToken = null;
    }
  }

  async getMe(): Promise<MeResponse> {
    return this.request<MeResponse>('/me', { method: 'GET' });
  }

  async getAuthProviders(): Promise<AuthProvidersResponse> {
    return this.request<AuthProvidersResponse>('/auth/providers', {
      method: 'GET',
      skipAuthRefresh: true,
    });
  }

  async forgotPassword(dto: ForgotPasswordDto): Promise<{ ok: true }> {
    return this.request<{ ok: true }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(dto),
      skipAuthRefresh: true,
    });
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ ok: true }> {
    return this.request<{ ok: true }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(dto),
      skipAuthRefresh: true,
    });
  }

  getOAuthStartUrl(provider: 'google' | 'github'): string {
    return this.buildUrl(`/auth/oauth/${provider}/start`);
  }

  async createWorkspace(dto: CreateWorkspaceDto): Promise<{ workspace: WorkspaceSummary }> {
    return this.request<{ workspace: WorkspaceSummary }>('/workspaces', {
      method: 'POST',
      body: JSON.stringify(dto),
    });
  }

  async getWorkspace(id: string): Promise<{ workspace: WorkspaceSummary }> {
    return this.request<{ workspace: WorkspaceSummary }>(`/workspaces/${encodeURIComponent(id)}`, {
      method: 'GET',
    });
  }

  async updateWorkspace(
    id: string,
    dto: UpdateWorkspaceDto,
  ): Promise<{ workspace: WorkspaceSummary }> {
    return this.request<{ workspace: WorkspaceSummary }>(`/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(dto),
    });
  }

  async listWorkspaceMembers(workspaceId: string): Promise<{ members: WorkspaceMemberDto[] }> {
    return this.request<{ members: WorkspaceMemberDto[] }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/members`,
      { method: 'GET' },
    );
  }

  async updateWorkspaceMemberRole(
    workspaceId: string,
    userId: string,
    dto: UpdateMemberRoleDto,
  ): Promise<{ member: WorkspaceMemberDto }> {
    return this.request<{ member: WorkspaceMemberDto }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(dto),
      },
    );
  }

  async removeWorkspaceMember(workspaceId: string, userId: string): Promise<void> {
    return this.request<void>(
      `/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    );
  }

  async createWorkspaceInvite(
    workspaceId: string,
    dto: CreateInviteDto,
  ): Promise<InviteResponse> {
    return this.request<InviteResponse>(
      `/workspaces/${encodeURIComponent(workspaceId)}/invites`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async acceptInvite(token: string): Promise<{ workspace: WorkspaceSummary }> {
    return this.request<{ workspace: WorkspaceSummary }>(
      `/invites/${encodeURIComponent(token)}/accept`,
      { method: 'POST' },
    );
  }

  async listProjects(
    workspaceId: string,
    options?: { cursor?: string; limit?: number },
  ): Promise<{ projects: ProjectSummary[]; nextCursor: string | null }> {
    const params = new URLSearchParams();
    if (options?.cursor) params.set('cursor', options.cursor);
    if (options?.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    return this.request<{ projects: ProjectSummary[]; nextCursor: string | null }>(
      `/workspaces/${encodeURIComponent(workspaceId)}/projects${qs ? `?${qs}` : ''}`,
      { method: 'GET' },
    );
  }

  async createProject(
    workspaceId: string,
    dto: CreateProjectDto,
  ): Promise<ProjectDetailResponse> {
    return this.request<ProjectDetailResponse>(
      `/workspaces/${encodeURIComponent(workspaceId)}/projects`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async getProject(projectId: string): Promise<ProjectDetailResponse> {
    return this.request<ProjectDetailResponse>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'GET',
    });
  }

  async updateProject(
    projectId: string,
    dto: UpdateProjectDto,
  ): Promise<ProjectDetailResponse> {
    return this.request<ProjectDetailResponse>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(dto),
    });
  }

  async deleteProject(projectId: string): Promise<void> {
    return this.request<void>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
  }

  async duplicateProject(projectId: string): Promise<ProjectDetailResponse> {
    return this.request<ProjectDetailResponse>(
      `/projects/${encodeURIComponent(projectId)}/duplicate`,
      { method: 'POST' },
    );
  }

  async issueRealtimeTicket(projectId: string): Promise<RealtimeTicketResponse> {
    return this.request<RealtimeTicketResponse>(
      `/projects/${encodeURIComponent(projectId)}/realtime-ticket`,
      { method: 'POST' },
    );
  }

  async listProjectMembers(projectId: string): Promise<ProjectMemberDto[]> {
    return this.request<ProjectMemberDto[]>(
      `/projects/${encodeURIComponent(projectId)}/members`,
      { method: 'GET' },
    );
  }

  async setProjectMemberRole(
    projectId: string,
    userId: string,
    dto: UpdateProjectMemberDto,
  ): Promise<ProjectMemberDto> {
    return this.request<ProjectMemberDto>(
      `/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(dto),
      },
    );
  }

  async clearProjectMemberOverride(projectId: string, userId: string): Promise<void> {
    return this.request<void>(
      `/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    );
  }

  async createAssetUploadUrl(
    projectId: string,
    dto: CreateUploadUrlDto,
  ): Promise<UploadUrlResponse> {
    return this.request<UploadUrlResponse>(
      `/projects/${encodeURIComponent(projectId)}/assets/upload-url`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async confirmAsset(assetId: string): Promise<{ asset: AssetDto }> {
    return this.request<{ asset: AssetDto }>(
      `/assets/${encodeURIComponent(assetId)}/confirm`,
      { method: 'POST' },
    );
  }

  async listProjectAssets(projectId: string): Promise<{ assets: AssetDto[] }> {
    return this.request<{ assets: AssetDto[] }>(
      `/projects/${encodeURIComponent(projectId)}/assets`,
    );
  }

  async getAssetUrl(assetId: string): Promise<AssetUrlResponse> {
    return this.request<AssetUrlResponse>(
      `/assets/${encodeURIComponent(assetId)}/url`,
    );
  }

  async listProjectVersions(projectId: string): Promise<{ versions: VersionSummary[] }> {
    return this.request<{ versions: VersionSummary[] }>(
      `/projects/${encodeURIComponent(projectId)}/versions`,
      { method: 'GET' },
    );
  }

  async createProjectVersion(
    projectId: string,
    dto: CreateVersionDto,
  ): Promise<{ version: VersionSummary }> {
    return this.request<{ version: VersionSummary }>(
      `/projects/${encodeURIComponent(projectId)}/versions`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async getVersionPreview(projectId: string, versionId: string): Promise<VersionPreview> {
    return this.request<VersionPreview>(
      `/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/preview`,
      { method: 'GET' },
    );
  }

  async restoreProjectVersion(
    projectId: string,
    versionId: string,
    body?: RestoreVersionBodyDto,
  ): Promise<RestoreVersionResponse> {
    return this.request<RestoreVersionResponse>(
      `/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    );
  }

  async createProjectExport(
    projectId: string,
    dto: CreateExportDto,
  ): Promise<ExportJobResponse> {
    return this.request<ExportJobResponse>(
      `/projects/${encodeURIComponent(projectId)}/exports`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async getExportJob(jobId: string): Promise<ExportJobResponse> {
    return this.request<ExportJobResponse>(
      `/exports/${encodeURIComponent(jobId)}`,
      { method: 'GET' },
    );
  }

  async refreshProjectThumbnail(projectId: string): Promise<{ thumbnailUrl: string }> {
    return this.request<{ thumbnailUrl: string }>(
      `/projects/${encodeURIComponent(projectId)}/thumbnail`,
      { method: 'POST' },
    );
  }

  async fetchProjectThumbnailObjectUrl(projectId: string): Promise<string | null> {
    const response = await this.authorizedFetch(
      `/projects/${encodeURIComponent(projectId)}/thumbnail`,
      { method: 'GET' },
      'image/webp,image/*',
    );
    if (!response.ok) {
      return null;
    }
    const blob = await response.blob();
    if (blob.size === 0) {
      return null;
    }
    return URL.createObjectURL(blob);
  }

  async listProjectComments(projectId: string): Promise<{ threads: CommentThreadDto[] }> {
    return this.request<{ threads: CommentThreadDto[] }>(
      `/projects/${encodeURIComponent(projectId)}/comments`,
      { method: 'GET' },
    );
  }

  async createCommentThread(
    projectId: string,
    dto: CreateCommentThreadDto,
  ): Promise<{ thread: CommentThreadDto }> {
    return this.request<{ thread: CommentThreadDto }>(
      `/projects/${encodeURIComponent(projectId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async replyCommentThread(
    projectId: string,
    threadId: string,
    dto: ReplyCommentDto,
  ): Promise<{ thread: CommentThreadDto }> {
    return this.request<{ thread: CommentThreadDto }>(
      `/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(threadId)}/replies`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async resolveCommentThread(
    projectId: string,
    threadId: string,
    dto: ResolveCommentDto,
  ): Promise<{ thread: CommentThreadDto }> {
    return this.request<{ thread: CommentThreadDto }>(
      `/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(threadId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(dto),
      },
    );
  }

  async deleteCommentThread(projectId: string, threadId: string): Promise<void> {
    return this.request<void>(
      `/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(threadId)}`,
      { method: 'DELETE' },
    );
  }

  async getProjectShareLink(projectId: string): Promise<{ shareLink: ShareLinkDto | null }> {
    return this.request<{ shareLink: ShareLinkDto | null }>(
      `/projects/${encodeURIComponent(projectId)}/share-link`,
      { method: 'GET' },
    );
  }

  async updateProjectShareLink(
    projectId: string,
    dto: UpdateShareLinkDto,
  ): Promise<{ shareLink: ShareLinkDto }> {
    return this.request<{ shareLink: ShareLinkDto }>(
      `/projects/${encodeURIComponent(projectId)}/share-link`,
      {
        method: 'PUT',
        body: JSON.stringify(dto),
      },
    );
  }

  async resolvePublicShare(token: string): Promise<PublicShareResolveResponse> {
    return this.request<PublicShareResolveResponse>(
      `/share/${encodeURIComponent(token)}`,
      { method: 'GET', skipAuthRefresh: true },
    );
  }

  async listTemplates(): Promise<{ templates: TemplateSummaryDto[] }> {
    return this.request<{ templates: TemplateSummaryDto[] }>('/templates', { method: 'GET' });
  }

  async createProjectFromTemplate(
    workspaceId: string,
    dto: CreateProjectFromTemplateDto,
  ): Promise<ProjectDetailResponse> {
    return this.request<ProjectDetailResponse>(
      `/workspaces/${encodeURIComponent(workspaceId)}/projects/from-template`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async executeAiTool(
    projectId: string,
    dto: ExecuteAiToolDto,
  ): Promise<ExecuteAiToolResult> {
    return this.request<ExecuteAiToolResult>(
      `/projects/${encodeURIComponent(projectId)}/ai/tool`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async sendAiChat(projectId: string, dto: AiChatRequestDto): Promise<AiChatResponse> {
    return this.request<AiChatResponse>(
      `/projects/${encodeURIComponent(projectId)}/ai/chat`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async generate3DModel(
    projectId: string,
    dto: CreateGen3DJobDto,
  ): Promise<Gen3DJobResponse> {
    return this.request<Gen3DJobResponse>(
      `/projects/${encodeURIComponent(projectId)}/3d/generate`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async getGen3DJob(jobId: string): Promise<Gen3DJobResponse> {
    return this.request<Gen3DJobResponse>(`/3d/jobs/${encodeURIComponent(jobId)}`, {
      method: 'GET',
    });
  }

  async getGen3DProviders(): Promise<Gen3DProvidersStatus> {
    return this.request<Gen3DProvidersStatus>('/3d/gen3d/providers', {
      method: 'GET',
    });
  }

  async render3DVideo(
    projectId: string,
    dto: CreateRender3DJobDto,
  ): Promise<Render3DJobResponse> {
    return this.request<Render3DJobResponse>(
      `/projects/${encodeURIComponent(projectId)}/3d/render`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }

  async getBlenderScript(projectId: string): Promise<{ script: string }> {
    return this.request<{ script: string }>(
      `/projects/${encodeURIComponent(projectId)}/3d/blender-script`,
      { method: 'GET' },
    );
  }

  async getRender3DJob(jobId: string): Promise<Render3DJobResponse> {
    return this.request<Render3DJobResponse>(
      `/3d/jobs/${encodeURIComponent(jobId)}`,
      { method: 'GET' },
    );
  }

  async listBridge2DFrames(projectId: string): Promise<Bridge2DFramesResponse> {
    return this.request<Bridge2DFramesResponse>(
      `/projects/${encodeURIComponent(projectId)}/bridge/2d-frames`,
      { method: 'GET' },
    );
  }

  async fetchBridge2DFrameTextureDataUrl(
    sourceProjectId: string,
    frameId: string,
  ): Promise<string> {
    const url = this.buildUrl(
      `/projects/${encodeURIComponent(sourceProjectId)}/bridge/2d-frames/${encodeURIComponent(frameId)}/texture`,
    );
    const headers: Record<string, string> = {};
    if (this.accessToken) {
      headers.Authorization = `Bearer ${this.accessToken}`;
    }
    const res = await this.fetchImpl(url, {
      method: 'GET',
      credentials: 'include',
      headers,
    });
    if (!res.ok) {
      throw new NovaApiError(res.status, 'BRIDGE_TEXTURE_FAILED', 'Failed to render 2D frame texture');
    }
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('Failed to encode texture data URL'));
      reader.readAsDataURL(blob);
    });
  }

  async send3DSnapshotTo2D(
    projectId: string,
    dto: BridgeSnapshotTo2DDto,
  ): Promise<BridgeSnapshotTo2DResponse> {
    return this.request<BridgeSnapshotTo2DResponse>(
      `/projects/${encodeURIComponent(projectId)}/bridge/snapshot-to-2d`,
      {
        method: 'POST',
        body: JSON.stringify(dto),
      },
    );
  }
}

export const apiClient = new NovaApiClient();
