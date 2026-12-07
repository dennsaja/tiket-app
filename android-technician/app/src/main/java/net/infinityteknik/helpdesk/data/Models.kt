package net.infinityteknik.helpdesk.data

data class LoginResponse(
    val success: Boolean,
    val token: String?,
    val user: UserProfile?,
    val error: String?
)

data class UserProfile(
    val id: String,
    val name: String,
    val email: String,
    val role: String,
    val phone: String?,
    val avatarUrl: String?,
    val activeTicketsCount: Int = 0
)

data class TicketStatusHistoryItem(
    val id: String,
    val fromStatus: String?,
    val toStatus: String,
    val reason: String?,
    val createdAt: String
)

data class WorkReportSnapshot(
    val id: String,
    val summary: String,
    val actionTaken: String,
    val materialsUsed: String?,
    val finalResult: String?,
    val beforePhotos: List<String>,
    val afterPhotos: List<String>,
    val createdAt: String
)

data class TicketAttachment(val id: String, val name: String, val mimeType: String, val size: Long)

data class TicketItem(
    val id: String,
    val ticketNumber: Int,
    val title: String,
    val description: String?,
    val status: String,
    val priority: String,
    val ticketType: String?,
    val reporterName: String?,
    val reporterPhone: String?,
    val reporterAddress: String?,
    val reporterMapUrl: String?,
    val latitude: Double?,
    val longitude: Double?,
    val isLead: Boolean,
    val createdAt: String,
    val updatedAt: String,
    val slaFirstResponseDue: String? = null,
    val slaResolutionDue: String? = null,
    val resolution: String? = null,
    val resolvedAt: String? = null,
    val specDataJson: String? = null,
    val statusHistory: List<TicketStatusHistoryItem> = emptyList(),
    val latestReport: WorkReportSnapshot? = null,
    val categoryName: String? = null,
    val subcategoryName: String? = null,
    val departmentName: String? = null,
    val requesterName: String? = null,
    val attachments: List<TicketAttachment> = emptyList()
)

data class TicketMessage(
    val id: String,
    val ticketId: String,
    val authorId: String,
    val content: String,
    val type: String, // "public" or "internal_note"
    val createdAt: String,
    val authorName: String?,
    val authorRole: String?,
    val authorAvatarUrl: String? = null
)

data class ChatRoom(
    val ticketId: String, val ticketNumber: Int, val title: String, val status: String,
    val department: String, val lastMessage: String?, val lastAuthor: String?,
    val lastMessageId: String?, val lastAuthorId: String?, val updatedAt: String
)

data class TeamThread(val room: ChatRoom, val messages: List<TicketMessage>)

data class LocationPayload(
    val latitude: Double,
    val longitude: Double,
    val accuracy: Float?,
    val speed: Float?,
    val heading: Float?,
    val battery: Int?,
    val activeTicketId: String? = null,
    val deviceTime: Long = System.currentTimeMillis()
)

data class OfflineActionItem(
    val id: String,
    val actionType: String, // "status_update", "coord_update", "work_report"
    val ticketId: String,
    val ticketNumber: Int,
    val status: String?,
    val notes: String?,
    val latitude: Double?,
    val longitude: Double?,
    val distanceMeters: Double?,
    val odpCoordinateType: String? = null,
    val reportSummary: String? = null,
    val reportActionTaken: String? = null,
    val reportMaterials: String? = null,
    val reportFinalResult: String? = null,
    val reportTechnicalJson: String? = null,
    val beforePhotoPaths: List<String> = emptyList(),
    val afterPhotoPaths: List<String> = emptyList(),
    val createdAt: Long = System.currentTimeMillis()
)

data class ReportDraftData(
    val ticketId: String,
    val summary: String = "",
    val actionTaken: String = "",
    val materialsUsed: String = "",
    val finalResult: String = "",
    val ontSerial: String = "",
    val routerType: String = "",
    val ssidName: String = "",
    val opticalPowerDbm: String = "",
    val odpNamePort: String = "",
    val cableLengthMeter: String = "",
    val pingSpeedResult: String = "",
    val rootCauseIndex: Int = 0,
    val customerRecipientName: String = "",
    val checkedIndices: Set<Int> = emptySet(),
    val beforePhotoPaths: List<String> = emptyList(),
    val afterPhotoPaths: List<String> = emptyList(),
    val updatedAt: Long = System.currentTimeMillis()
)

data class NotificationItem(
    val id: String,
    val type: String,
    val title: String,
    val message: String,
    val ticketId: String?,
    val ticketNumber: Int,
    val ticketTitle: String,
    val ticketStatus: String,
    val ticketPriority: String,
    val ticketType: String?,
    val reporterName: String?,
    val reporterPhone: String?,
    val reporterAddress: String?,
    val reporterMapUrl: String?,
    val ticketDescription: String?,
    val isRead: Boolean,
    val createdAt: String
)

data class NotificationsPayload(
    val notifications: List<NotificationItem>,
    val unreadCount: Int
)

data class CpeOpticalData(
    val rxPowerDbm: Double?,
    val txPowerDbm: Double?,
    val oltRxPowerDbm: Double?,
    val temperatureC: Double?,
    val voltageV: Double?,
    val biasCurrentMa: Double?,
    val health: String,
    val healthLabel: String
)

data class CpeWanInterfaceData(
    val name: String,
    val connectionType: String,
    val status: String,
    val pppoeUsername: String?,
    val ipv4: String?,
    val ipv6: String?,
    val macAddress: String?,
    val vlanId: Int?,
    val uptimeSeconds: Long?,
    val path: String? = null
)

data class CpeWanData(
    val pppoeUsername: String?,
    val connectionType: String?,
    val status: String?,
    val ipv4: String?,
    val ipv6: String?,
    val macAddress: String?,
    val vlanId: Int?,
    val gateway: String?,
    val dnsServers: String?,
    val uptimeSeconds: Long?,
    val interfaces: List<CpeWanInterfaceData> = emptyList()
)

data class CpeSsidData(
    val index: Int,
    val band: String,
    val ssid: String,
    val enabled: Boolean,
    val channel: String?,
    val standard: String?,
    val securityMode: String?,
    val associatedCount: Int,
    val bssid: String?
)

data class CpeConnectedHostData(
    val hostName: String,
    val ipAddress: String?,
    val macAddress: String?,
    val interfaceType: String,
    val rssiDbm: Int?,
    val active: Boolean
)

data class CpeLinkedTicketData(
    val id: String,
    val ticketNumber: Int,
    val title: String,
    val status: String,
    val reporterName: String?,
    val pppoeAccount: String?,
    val ontSerialNumber: String?
)

data class CpeDeviceData(
    val deviceId: String,
    val serialNumber: String?,
    val manufacturer: String?,
    val model: String?,
    val softwareVersion: String?,
    val online: Boolean,
    val lastInformAt: String?,
    val uptimeSeconds: Long?,
    val optical: CpeOpticalData,
    val wan: CpeWanData,
    val ssids: List<CpeSsidData>,
    val connectedDevices: List<CpeConnectedHostData>,
    val linkedTicket: CpeLinkedTicketData? = null,
    val ponMode: String? = null,
    val activeDevicesCount: Int? = null
)

data class CpeConnectionState(
    val configured: Boolean,
    val reachable: Boolean,
    val source: String,
    val endpointMasked: String?,
    val message: String
)

data class CpeLookupPayload(
    val query: String,
    val mode: String,
    val connection: CpeConnectionState,
    val devices: List<CpeDeviceData>,
    val matchedTickets: List<CpeLinkedTicketData>
)

data class CpeRefreshPayload(
    val refreshed: Boolean,
    val message: String,
    val device: CpeDeviceData?
)

data class CpeActionPayload(
    val executed: Boolean,
    val queued: Boolean,
    val message: String,
    val device: CpeDeviceData?
)

data class OltSystemStatusData(
    val oltId: String,
    val oltName: String,
    val host: String,
    val reachable: Boolean,
    val latencyMs: Int,
    val sysName: String?,
    val sysDescr: String?,
    val uptimeSeconds: Long?,
    val detectedVendor: String,
    val onuCount: Int,
    val message: String
)

data class OltOnuData(
    val index: String,
    val oltId: String,
    val oltName: String,
    val ponPort: String,
    val onuId: String,
    val name: String?,
    val serialNumber: String?,
    val macAddress: String?,
    val status: String,
    val statusRaw: String?,
    val rxPowerDbm: Double?,
    val txPowerDbm: Double?,
    val oltRxPowerDbm: Double?,
    val distanceMeters: Int?,
    val lastDownCause: String?,
    val health: String,
    val healthLabel: String
)

data class OltLookupPayload(
    val query: String,
    val configured: Boolean,
    val systemStatuses: List<OltSystemStatusData>,
    val onus: List<OltOnuData>,
    val matchedHint: String?
)
