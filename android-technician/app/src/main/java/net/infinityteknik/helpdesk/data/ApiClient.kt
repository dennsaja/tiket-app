package net.infinityteknik.helpdesk.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

class ApiException(val statusCode: Int, message: String) : Exception(message)

object ApiClient {
    suspend fun getStaffOverview(serverUrl: String, token: String): Result<JSONObject> = withContext(Dispatchers.IO) {
        runCatching { JSONObject(jsonResponse(Request.Builder().url(serverUrl + "/api/mobile/overview").header("Authorization", "Bearer " + token).build())) }
    }
    suspend fun getStaffMap(serverUrl: String, token: String): Result<JSONObject> = withContext(Dispatchers.IO) {
        runCatching {
            val locations = JSONObject(jsonResponse(Request.Builder().url(serverUrl + "/api/technicians/location").header("Authorization", "Bearer " + token).build()))
            val topology = JSONObject(jsonResponse(Request.Builder().url(serverUrl + "/api/admin/map/topology").header("Authorization", "Bearer " + token).build()))
            JSONObject().put("locations", locations).put("topology", topology)
        }
    }
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(25, TimeUnit.SECONDS)
        .build()

    private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

    suspend fun getMobileConfiguration(serverUrl: String, token: String): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder().url("$serverUrl/api/mobile/config")
                .header("Authorization", "Bearer $token").header("Cache-Control", "no-cache").build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw ApiException(response.code, "Pembaruan belum dapat dimuat")
                val body = response.body ?: error("Konfigurasi kosong")
                val source = body.source()
                // Bound both advertised and actual body size before parsing/caching.
                require(body.contentLength() <= 8192 && !source.request(8193)) { "Konfigurasi terlalu besar" }
                source.readUtf8()
            }
        }
    }

    private fun JSONObject.optNullableString(key: String): String? {
        if (!has(key) || isNull(key)) return null
        val v = optString(key)
        return if (v.isEmpty() || v == "null") null else v
    }

    suspend fun acknowledgeConfiguration(serverUrl: String, token: String, version: Long, appCode: Long, appVersion: String): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            val body = JSONObject().put("version", version).put("appVersionCode", appCode).put("appVersion", appVersion)
            jsonResponse(Request.Builder().url("$serverUrl/api/mobile/config").header("Authorization", "Bearer $token")
                .post(body.toString().toRequestBody(JSON_MEDIA_TYPE)).build())
            true
        }
    }

    suspend fun login(serverUrl: String, email: String, pass: String): Result<LoginResponse> =
        withContext(Dispatchers.IO) {
            try {
                val json = JSONObject().apply {
                    put("email", email.trim())
                    put("password", pass)
                }

                val request = Request.Builder()
                    .url("$serverUrl/api/mobile/auth/login")
                    .post(json.toString().toRequestBody(JSON_MEDIA_TYPE))
                    .build()

                client.newCall(request).execute().use { response ->
                    val bodyStr = response.body?.string() ?: ""
                    val resJson = JSONObject(bodyStr)

                    if (response.isSuccessful && resJson.optBoolean("success", false)) {
                        val token = resJson.getString("token")
                        val uObj = resJson.getJSONObject("user")
                        val user = UserProfile(
                            id = uObj.getString("id"),
                            name = uObj.getString("name"),
                            email = uObj.getString("email"),
                            role = uObj.getString("role"),
                            phone = uObj.optNullableString("phone"),
                            avatarUrl = uObj.optNullableString("avatarUrl")
                        )
                        Result.success(LoginResponse(true, token, user, null))
                    } else {
                        val errMsg = resJson.optString("error", "Login gagal (${response.code})")
                        Result.failure(ApiException(response.code, errMsg))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun getMe(serverUrl: String, token: String): Result<UserProfile> =
        withContext(Dispatchers.IO) {
            try {
                val request = Request.Builder()
                    .url("$serverUrl/api/mobile/auth/me")
                    .addHeader("Authorization", "Bearer $token")
                    .get()
                    .build()

                client.newCall(request).execute().use { response ->
                    val bodyStr = response.body?.string() ?: ""
                    val resJson = JSONObject(bodyStr)

                    if (response.isSuccessful && resJson.optBoolean("success", false)) {
                        val uObj = resJson.getJSONObject("user")
                        val user = UserProfile(
                            id = uObj.getString("id"),
                            name = uObj.getString("name"),
                            email = uObj.getString("email"),
                            role = uObj.getString("role"),
                            phone = uObj.optNullableString("phone"),
                            avatarUrl = uObj.optNullableString("avatarUrl"),
                            activeTicketsCount = uObj.optInt("activeTicketsCount", 0)
                        )
                        Result.success(user)
                    } else {
                        Result.failure(ApiException(response.code, resJson.optString("error", "Gagal memuat profil")))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    fun parseChatRoom(o: JSONObject): ChatRoom {
        val last = o.optJSONObject("lastMessage")
        return ChatRoom(o.optString("ticketId", o.optString("id")), o.optInt("ticketNumber"), o.optString("title"),
            o.optString("status"), o.optJSONObject("department")?.optString("name") ?: "Tim HelpDesk",
            last?.optNullableString("content"), last?.optNullableString("authorName"), last?.optNullableString("id"),
            last?.optNullableString("authorId"), last?.optString("createdAt") ?: o.optString("updatedAt"))
    }
    fun parseTeamMessage(o: JSONObject, ticketId: String): TicketMessage {
        val author = o.optJSONObject("author")
        return TicketMessage(o.getString("id"), ticketId, o.optString("authorId", author?.optString("id").orEmpty()),
            o.getString("content"), "internal_note", o.optString("createdAt"), author?.optNullableString("name"),
            author?.optNullableString("role"), author?.optNullableString("avatarUrl"))
    }
    private fun jsonResponse(request: Request): String = client.newCall(request).execute().use { response ->
        val body = response.body?.string().orEmpty()
        if (!response.isSuccessful) throw ApiException(response.code, try { JSONObject(body).optString("error", "Permintaan gagal") } catch (_: Exception) { "Server belum dapat dihubungi (" + response.code + ")" })
        body
    }
    suspend fun getChatRooms(serverUrl: String, token: String): Result<List<ChatRoom>> = withContext(Dispatchers.IO) {
        runCatching {
            val list = mutableListOf<ChatRoom>()
            var page = 1
            do {
                val arr = JSONArray(jsonResponse(Request.Builder().url(serverUrl + "/api/chat/rooms?page=" + page + "&perPage=100").header("Authorization", "Bearer " + token).build()))
                for (i in 0 until arr.length()) list.add(parseChatRoom(arr.getJSONObject(i)))
                page++
            } while (arr.length() == 100 && page <= 100)
            list.distinctBy { it.ticketId }
        }
    }
    suspend fun getTeamThread(serverUrl: String, token: String, ticketId: String): Result<TeamThread> = withContext(Dispatchers.IO) {
        runCatching {
            val json = JSONObject(jsonResponse(Request.Builder().url(serverUrl + "/api/chat/rooms/" + ticketId).header("Authorization", "Bearer " + token).build()))
            val arr = json.getJSONArray("messages")
            TeamThread(parseChatRoom(json.getJSONObject("ticket")), (0 until arr.length()).map { parseTeamMessage(arr.getJSONObject(it), ticketId) })
        }
    }
    suspend fun sendTeamMessage(serverUrl: String, token: String, ticketId: String, content: String): Result<Boolean> = withContext(Dispatchers.IO) {
        runCatching {
            jsonResponse(Request.Builder().url(serverUrl + "/api/chat/rooms/" + ticketId).header("Authorization", "Bearer " + token)
                .post(JSONObject().put("content", content.trim()).toString().toRequestBody(JSON_MEDIA_TYPE)).build())
            true
        }
    }
    suspend fun updateProfile(serverUrl: String, token: String, data: JSONObject): Result<Pair<UserProfile, String>> = withContext(Dispatchers.IO) {
        runCatching {
            val response = JSONObject(jsonResponse(Request.Builder().url(serverUrl + "/api/mobile/profile").header("Authorization", "Bearer " + token)
                .patch(data.toString().toRequestBody(JSON_MEDIA_TYPE)).build()))
            val user = response.getJSONObject("user")
            UserProfile(user.getString("id"), user.getString("name"), user.getString("email"), user.getString("role"),
                user.optNullableString("phone"), user.optNullableString("avatarUrl")) to response.getString("token")
        }
    }
    suspend fun updateAvatar(serverUrl: String, token: String, jpeg: File?): Result<String?> = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder().url(serverUrl + "/api/users/avatar").header("Authorization", "Bearer " + token)
            if (jpeg == null) request.delete() else request.post(MultipartBody.Builder().setType(MultipartBody.FORM)
                .addFormDataPart("file", "profile.jpg", jpeg.asRequestBody("image/jpeg".toMediaType())).build())
            val response = JSONObject(jsonResponse(request.build()))
            response.optNullableString("avatarUrl")
        }
    }

    suspend fun getTicketDetail(serverUrl: String, token: String, ticketId: String): Result<TicketItem> = withContext(Dispatchers.IO) {
        runCatching { parseTicketObject(JSONObject(jsonResponse(Request.Builder().url(serverUrl + "/api/mobile/tickets/" + ticketId)
            .header("Authorization", "Bearer " + token).build())).getJSONObject("ticket")) }
    }
    suspend fun getReportImage(serverUrl: String, token: String, path: String): Result<android.graphics.Bitmap> = withContext(Dispatchers.IO) {
        runCatching {
            val base = java.net.URI(serverUrl); val resolved = base.resolve(path)
            require(resolved.scheme == "https" && resolved.host == base.host) { "Alamat foto tidak valid" }
            client.newCall(Request.Builder().url(resolved.toString()).header("Authorization", "Bearer " + token).build()).execute().use { response ->
                if(!response.isSuccessful) throw ApiException(response.code,"Foto belum dapat dimuat")
                val body = response.body ?: throw java.io.IOException("Foto kosong")
                val output = java.io.ByteArrayOutputStream()
                body.byteStream().use { stream ->
                    val buffer = ByteArray(8192)
                    while(true) { val count = stream.read(buffer); if(count < 0) break
                        if(output.size() + count > 15 * 1024 * 1024) throw java.io.IOException("Foto terlalu besar")
                        output.write(buffer,0,count)
                    }
                }
                val bytes = output.toByteArray()
                val options = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
                android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.size,options)
                require(options.outWidth > 0 && options.outHeight > 0) { "Format foto tidak didukung" }
                var sample=1; while(options.outWidth/sample > 1600 || options.outHeight/sample > 1600) sample*=2
                android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.size,android.graphics.BitmapFactory.Options().apply { inSampleSize=sample }) ?: throw java.io.IOException("Foto tidak dapat dibaca")
            }
        }
    }

    suspend fun downloadAttachment(context: android.content.Context, serverUrl: String, token: String, attachment: TicketAttachment): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val target = File(context.cacheDir,"attachments").apply { mkdirs() }
            val safeName = attachment.name.replace(Regex("[^a-zA-Z0-9._ -]"),"_").take(150).ifBlank { "lampiran" }
            val file = File(target, java.util.UUID.randomUUID().toString()+"-"+safeName)
            try {
                client.newCall(Request.Builder().url(serverUrl+"/api/attachments/"+attachment.id).header("Authorization","Bearer "+token).build()).execute().use { response ->
                    if(!response.isSuccessful) throw ApiException(response.code,"Lampiran belum dapat diunduh")
                    val body=response.body ?: throw java.io.IOException("Lampiran kosong")
                    require(body.contentLength() <= 15L*1024*1024) { "Lampiran terlalu besar" }
                    body.byteStream().use { input -> file.outputStream().use { output ->
                        var size=0L; val buffer=ByteArray(8192)
                        while(true) { val count=input.read(buffer); if(count<0) break
                            size+=count; require(size<=15L*1024*1024) { "Lampiran terlalu besar" }; output.write(buffer,0,count)
                        }
                    } }
                }
                file
            } catch(error:Exception) { file.delete(); throw error }
        }
    }

    suspend fun sendLocation(serverUrl: String, token: String, loc: LocationPayload): Result<Boolean> =
        withContext(Dispatchers.IO) {
            try {
                val json = JSONObject().apply {
                    put("latitude", loc.latitude)
                    put("longitude", loc.longitude)
                    if (loc.accuracy != null) put("accuracy", loc.accuracy.toDouble())
                    if (loc.speed != null) put("speed", loc.speed.toDouble())
                    if (loc.heading != null) put("heading", loc.heading.toDouble())
                    if (loc.battery != null && loc.battery in 0..100) put("battery", loc.battery)
                    if (!loc.activeTicketId.isNullOrBlank()) put("activeTicketId", loc.activeTicketId)
                    put("deviceTime", loc.deviceTime)
                }

                val request = Request.Builder()
                    .url("$serverUrl/api/technicians/location")
                    .addHeader("Authorization", "Bearer $token")
                    .post(json.toString().toRequestBody(JSON_MEDIA_TYPE))
                    .build()

                client.newCall(request).execute().use { response ->
                    if (response.isSuccessful) {
                        Result.success(true)
                    } else {
                        Result.failure(Exception("HTTP ${response.code}"))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun sendLocationBatch(serverUrl: String, token: String, batch: List<LocationPayload>): Result<Boolean> =
        withContext(Dispatchers.IO) {
            try {
                if (batch.isEmpty()) return@withContext Result.success(true)
                val arr = JSONArray()
                for (loc in batch) {
                    arr.put(JSONObject().apply {
                        put("latitude", loc.latitude)
                        put("longitude", loc.longitude)
                        if (loc.accuracy != null) put("accuracy", loc.accuracy.toDouble())
                        if (loc.speed != null) put("speed", loc.speed.toDouble())
                        if (loc.heading != null) put("heading", loc.heading.toDouble())
                        if (loc.battery != null && loc.battery in 0..100) put("battery", loc.battery)
                        if (!loc.activeTicketId.isNullOrBlank()) put("activeTicketId", loc.activeTicketId)
                        put("deviceTime", loc.deviceTime)
                    })
                }
                val latest = batch.last()
                val json = JSONObject().apply {
                    put("latitude", latest.latitude)
                    put("longitude", latest.longitude)
                    put("batch", arr)
                }

                val request = Request.Builder()
                    .url("$serverUrl/api/technicians/location")
                    .addHeader("Authorization", "Bearer $token")
                    .post(json.toString().toRequestBody(JSON_MEDIA_TYPE))
                    .build()

                client.newCall(request).execute().use { response ->
                    if (response.isSuccessful) {
                        Result.success(true)
                    } else {
                        Result.failure(Exception("HTTP ${response.code}"))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun stopLocation(serverUrl: String, token: String): Result<Boolean> =
        withContext(Dispatchers.IO) {
            try {
                val request = Request.Builder()
                    .url("$serverUrl/api/technicians/location")
                    .addHeader("Authorization", "Bearer $token")
                    .delete()
                    .build()

                client.newCall(request).execute().use { response ->
                    Result.success(response.isSuccessful)
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    fun parseTicketObject(o: JSONObject): TicketItem {
        val shArr = o.optJSONArray("statusHistory") ?: JSONArray()
        val historyList = ArrayList<TicketStatusHistoryItem>()
        for (j in 0 until shArr.length()) {
            val h = shArr.getJSONObject(j)
            historyList.add(
                TicketStatusHistoryItem(
                    id = h.optString("id", "sh_$j"),
                    fromStatus = h.optNullableString("fromStatus"),
                    toStatus = h.optString("toStatus", "assigned"),
                    reason = h.optNullableString("reason"),
                    createdAt = h.optString("createdAt", "")
                )
            )
        }

        val repObj = o.optJSONObject("latestReport")
        val latestReport = if (repObj != null) {
            val bpArr = repObj.optJSONArray("beforePhotos") ?: JSONArray()
            val apArr = repObj.optJSONArray("afterPhotos") ?: JSONArray()
            val bp = (0 until bpArr.length()).mapNotNull { bpArr.optString(it).takeIf { s -> s.isNotBlank() } }
            val ap = (0 until apArr.length()).mapNotNull { apArr.optString(it).takeIf { s -> s.isNotBlank() } }
            WorkReportSnapshot(
                id = repObj.optString("id", ""),
                summary = repObj.optString("summary", ""),
                actionTaken = repObj.optString("actionTaken", ""),
                materialsUsed = repObj.optNullableString("materialsUsed"),
                finalResult = repObj.optNullableString("finalResult"),
                beforePhotos = bp,
                afterPhotos = ap,
                createdAt = repObj.optString("createdAt", "")
            )
        } else null

        val specObj = o.optJSONObject("specData")
        val specStr = specObj?.toString() ?: o.optNullableString("specDataJson")

        return TicketItem(
            id = o.getString("id"),
            ticketNumber = o.getInt("ticketNumber"),
            title = o.getString("title"),
            description = o.optNullableString("description"),
            status = o.getString("status"),
            priority = o.getString("priority"),
            ticketType = o.optNullableString("ticketType"),
            reporterName = o.optNullableString("reporterName"),
            reporterPhone = o.optNullableString("reporterPhone"),
            reporterAddress = o.optNullableString("reporterAddress"),
            reporterMapUrl = o.optNullableString("reporterMapUrl"),
            latitude = if (o.isNull("latitude") || !o.has("latitude")) null else o.optDouble("latitude"),
            longitude = if (o.isNull("longitude") || !o.has("longitude")) null else o.optDouble("longitude"),
            isLead = o.optBoolean("isLead", false),
            createdAt = o.optString("createdAt", ""),
            updatedAt = o.optString("updatedAt", ""),
            slaFirstResponseDue = o.optNullableString("slaFirstResponseDue"),
            slaResolutionDue = o.optNullableString("slaResolutionDue"),
            resolution = o.optNullableString("resolution"),
            resolvedAt = o.optNullableString("resolvedAt"),
            specDataJson = specStr,
            statusHistory = historyList,
            latestReport = latestReport,
            categoryName = o.optJSONObject("category")?.optNullableString("name") ?: o.optNullableString("categoryName"),
            subcategoryName = o.optJSONObject("subcategory")?.optNullableString("name") ?: o.optNullableString("subcategoryName"),
            departmentName = o.optJSONObject("department")?.optNullableString("name") ?: o.optNullableString("departmentName"),
            requesterName = o.optJSONObject("requester")?.optNullableString("name") ?: o.optNullableString("requesterName"),
            attachments = o.optJSONArray("attachments")?.let { files -> (0 until files.length()).mapNotNull { index ->
                val file = files.optJSONObject(index) ?: return@mapNotNull null
                val id = file.optNullableString("id") ?: return@mapNotNull null
                TicketAttachment(id, file.optNullableString("originalName") ?: file.optString("name", "Lampiran"), file.optString("mimeType", "application/octet-stream"), file.optLong("size"))
            } } ?: emptyList()
        )
    }

    fun ticketToJsonObject(t: TicketItem): JSONObject {
        return JSONObject().apply {
            put("id", t.id)
            put("ticketNumber", t.ticketNumber)
            put("title", t.title)
            put("description", t.description ?: JSONObject.NULL)
            put("status", t.status)
            put("priority", t.priority)
            put("ticketType", t.ticketType ?: JSONObject.NULL)
            put("reporterName", t.reporterName ?: JSONObject.NULL)
            put("reporterPhone", t.reporterPhone ?: JSONObject.NULL)
            put("reporterAddress", t.reporterAddress ?: JSONObject.NULL)
            put("reporterMapUrl", t.reporterMapUrl ?: JSONObject.NULL)
            put("latitude", t.latitude ?: JSONObject.NULL)
            put("longitude", t.longitude ?: JSONObject.NULL)
            put("isLead", t.isLead)
            put("createdAt", t.createdAt)
            put("updatedAt", t.updatedAt)
            put("slaFirstResponseDue", t.slaFirstResponseDue ?: JSONObject.NULL)
            put("slaResolutionDue", t.slaResolutionDue ?: JSONObject.NULL)
            put("resolution", t.resolution ?: JSONObject.NULL)
            put("resolvedAt", t.resolvedAt ?: JSONObject.NULL)
            put("specDataJson", t.specDataJson ?: JSONObject.NULL)
            put("categoryName", t.categoryName ?: JSONObject.NULL); put("subcategoryName", t.subcategoryName ?: JSONObject.NULL)
            put("departmentName", t.departmentName ?: JSONObject.NULL); put("requesterName", t.requesterName ?: JSONObject.NULL)
            put("attachments", JSONArray(t.attachments.map { file -> JSONObject().put("id", file.id).put("originalName", file.name).put("mimeType", file.mimeType).put("size", file.size) }))

            val shArr = JSONArray()
            for (sh in t.statusHistory) {
                shArr.put(JSONObject().apply {
                    put("id", sh.id)
                    put("fromStatus", sh.fromStatus ?: JSONObject.NULL)
                    put("toStatus", sh.toStatus)
                    put("reason", sh.reason ?: JSONObject.NULL)
                    put("createdAt", sh.createdAt)
                })
            }
            put("statusHistory", shArr)

            val rep = t.latestReport
            if (rep != null) {
                put("latestReport", JSONObject().apply {
                    put("id", rep.id)
                    put("summary", rep.summary)
                    put("actionTaken", rep.actionTaken)
                    put("materialsUsed", rep.materialsUsed ?: JSONObject.NULL)
                    put("finalResult", rep.finalResult ?: JSONObject.NULL)
                    put("beforePhotos", JSONArray(rep.beforePhotos))
                    put("afterPhotos", JSONArray(rep.afterPhotos))
                    put("createdAt", rep.createdAt)
                })
            }
        }
    }

    suspend fun getTickets(serverUrl: String, token: String): Result<List<TicketItem>> =
        withContext(Dispatchers.IO) {
            try {
                val request = Request.Builder()
                    .url("$serverUrl/api/mobile/tickets")
                    .addHeader("Authorization", "Bearer $token")
                    .get()
                    .build()

                client.newCall(request).execute().use { response ->
                    val bodyStr = response.body?.string() ?: ""
                    val resJson = JSONObject(bodyStr)

                    if (response.isSuccessful && resJson.optBoolean("success", false)) {
                        val arr: JSONArray = resJson.getJSONArray("tickets")
                        val list = ArrayList<TicketItem>()
                        for (i in 0 until arr.length()) {
                            val o = arr.getJSONObject(i)
                            list.add(parseTicketObject(o))
                        }
                        Result.success(list)
                    } else {
                        Result.failure(ApiException(response.code, resJson.optString("error", "Gagal mengambil daftar tiket")))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun updateTicketStatus(
        serverUrl: String,
        token: String,
        ticketId: String,
        status: String?,
        notes: String?,
        summary: String?,
        latitude: Double? = null,
        longitude: Double? = null,
        distanceMeters: Double? = null,
        updateCustomerCoordinates: Boolean = false,
        odpCoordinateType: String? = null
    ): Result<Boolean> =
        withContext(Dispatchers.IO) {
            try {
                val json = JSONObject().apply {
                    if (!status.isNullOrBlank()) put("status", status)
                    if (!notes.isNullOrBlank()) put("notes", notes)
                    if (!summary.isNullOrBlank()) put("resolutionSummary", summary)
                    if (latitude != null && latitude != 0.0) put("latitude", latitude)
                    if (longitude != null && longitude != 0.0) put("longitude", longitude)
                    if (distanceMeters != null) put("distanceMeters", distanceMeters)
                    if (updateCustomerCoordinates) put("updateCustomerCoordinates", true)
                    if (!odpCoordinateType.isNullOrBlank()) put("odpCoordinateType", odpCoordinateType)
                }

                val request = Request.Builder()
                    .url("$serverUrl/api/mobile/tickets/$ticketId")
                    .addHeader("Authorization", "Bearer $token")
                    .patch(json.toString().toRequestBody(JSON_MEDIA_TYPE))
                    .build()

                client.newCall(request).execute().use { response ->
                    if (response.isSuccessful) {
                        Result.success(true)
                    } else {
                        val err = response.body?.string() ?: ""
                        Result.failure(Exception("Gagal update status: $err"))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun getTicketMessages(serverUrl: String, token: String, ticketId: String): Result<List<TicketMessage>> =
        withContext(Dispatchers.IO) {
            try {
                val request = Request.Builder()
                    .url("$serverUrl/api/tickets/$ticketId/messages")
                    .addHeader("Authorization", "Bearer $token")
                    .get()
                    .build()

                client.newCall(request).execute().use { response ->
                    val bodyStr = response.body?.string() ?: ""
                    if (!response.isSuccessful) {
                        return@withContext Result.failure(Exception("HTTP ${response.code}"))
                    }

                    val arr = JSONArray(bodyStr)
                    val list = ArrayList<TicketMessage>()
                    for (i in 0 until arr.length()) {
                        val o = arr.getJSONObject(i)
                        val author = o.optJSONObject("author")
                        list.add(
                            TicketMessage(
                                id = o.getString("id"),
                                ticketId = o.getString("ticketId"),
                                authorId = o.getString("authorId"),
                                content = o.getString("content"),
                                type = o.optString("type", "public"),
                                createdAt = o.optString("createdAt", ""),
                                authorName = author?.optNullableString("name"),
                                authorRole = author?.optNullableString("role")
                            )
                        )
                    }
                    Result.success(list)
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun sendTicketMessage(
        serverUrl: String,
        token: String,
        ticketId: String,
        content: String,
        type: String = "public"
    ): Result<TicketMessage> =
        withContext(Dispatchers.IO) {
            try {
                val json = JSONObject().apply {
                    put("content", content.trim())
                    put("type", type)
                }

                val request = Request.Builder()
                    .url("$serverUrl/api/tickets/$ticketId/messages")
                    .addHeader("Authorization", "Bearer $token")
                    .post(json.toString().toRequestBody(JSON_MEDIA_TYPE))
                    .build()

                client.newCall(request).execute().use { response ->
                    val bodyStr = response.body?.string() ?: ""
                    if (!response.isSuccessful) {
                        val errMsg = try { JSONObject(bodyStr).optString("error", bodyStr) } catch (e: Exception) { bodyStr }
                        return@withContext Result.failure(ApiException(response.code, errMsg))
                    }

                    val o = JSONObject(bodyStr)
                    val author = o.optJSONObject("author")
                    val msg = TicketMessage(
                        id = o.getString("id"),
                        ticketId = o.getString("ticketId"),
                        authorId = o.getString("authorId"),
                        content = o.getString("content"),
                        type = o.optString("type", "public"),
                        createdAt = o.optString("createdAt", ""),
                        authorName = author?.optNullableString("name"),
                        authorRole = author?.optNullableString("role")
                    )
                    Result.success(msg)
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun submitWorkReport(
        serverUrl: String,
        token: String,
        ticketId: String,
        summary: String,
        actionTaken: String,
        materialsUsed: String,
        finalResult: String,
        beforePhotos: List<File>,
        afterPhotos: List<File>,
        technicalDataJson: String? = null,
        idempotencyKey: String = java.util.UUID.randomUUID().toString()
    ): Result<Boolean> =
        withContext(Dispatchers.IO) {
            try {
                val builder = MultipartBody.Builder().setType(MultipartBody.FORM)
                builder.addFormDataPart("summary", summary.trim())
                builder.addFormDataPart("actionTaken", actionTaken.trim())
                if (materialsUsed.isNotBlank()) builder.addFormDataPart("materialsUsed", materialsUsed.trim())
                if (finalResult.isNotBlank()) builder.addFormDataPart("finalResult", finalResult.trim())
                if (!technicalDataJson.isNullOrBlank()) builder.addFormDataPart("technicalDataJson", technicalDataJson)

                val mediaType = "image/jpeg".toMediaType()

                beforePhotos.forEachIndexed { i, file ->
                    if (file.exists() && file.length() > 0) {
                        builder.addFormDataPart("beforePhoto_$i", file.name, file.asRequestBody(mediaType))
                    }
                }

                afterPhotos.forEachIndexed { i, file ->
                    if (file.exists() && file.length() > 0) {
                        builder.addFormDataPart("afterPhoto_$i", file.name, file.asRequestBody(mediaType))
                    }
                }

                val request = Request.Builder()
                    .url("$serverUrl/api/tickets/$ticketId/work-report")
                    .header("Idempotency-Key", idempotencyKey)
                    .addHeader("Authorization", "Bearer $token")
                    .post(builder.build())
                    .build()

                client.newCall(request).execute().use { response ->
                    val bodyStr = response.body?.string() ?: ""
                    if (response.isSuccessful) {
                        Result.success(true)
                    } else {
                        val errMsg = try { JSONObject(bodyStr).optString("error", bodyStr) } catch (e: Exception) { bodyStr }
                        Result.failure(ApiException(response.code, errMsg))
                    }
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun getNotifications(serverUrl: String, token: String): Result<NotificationsPayload> =
        withContext(Dispatchers.IO) {
            try {
                val request = Request.Builder()
                    .url("$serverUrl/api/notifications?perPage=25")
                    .addHeader("Authorization", "Bearer $token")
                    .get()
                    .build()

                client.newCall(request).execute().use { response ->
                    val bodyStr = response.body?.string() ?: ""
                    if (!response.isSuccessful) {
                        return@withContext Result.failure(Exception("HTTP ${response.code}"))
                    }

                    val resJson = JSONObject(bodyStr)
                    val unreadCount = resJson.optInt("unreadCount", 0)
                    val arr = resJson.optJSONArray("notifications") ?: JSONArray()
                    val list = ArrayList<NotificationItem>()

                    for (i in 0 until arr.length()) {
                        val o = arr.getJSONObject(i)
                        val tObj = o.optJSONObject("ticket")
                        val dObj = o.optJSONObject("data")

                        val tNum = tObj?.optInt("ticketNumber", 0)
                            ?: dObj?.optInt("ticketNumber", 0) ?: 0
                        val tTitle = tObj?.optNullableString("title")
                            ?: dObj?.optNullableString("ticketTitle") ?: ""

                        list.add(
                            NotificationItem(
                                id = o.getString("id"),
                                type = o.optString("type", "ticket_updated"),
                                title = o.optString("title", "Notifikasi HelpDesk"),
                                message = o.optString("message", ""),
                                ticketId = o.optNullableString("ticketId"),
                                ticketNumber = tNum,
                                ticketTitle = tTitle,
                                ticketStatus = tObj?.optString("status", "assigned") ?: "assigned",
                                ticketPriority = tObj?.optString("priority", dObj?.optString("priority", "medium") ?: "medium") ?: "medium",
                                ticketType = tObj?.optNullableString("ticketType") ?: dObj?.optNullableString("ticketType"),
                                reporterName = tObj?.optNullableString("reporterName") ?: dObj?.optNullableString("reporterName"),
                                reporterPhone = tObj?.optNullableString("reporterPhone") ?: dObj?.optNullableString("reporterPhone"),
                                reporterAddress = tObj?.optNullableString("reporterAddress") ?: dObj?.optNullableString("reporterAddress"),
                                reporterMapUrl = tObj?.optNullableString("reporterMapUrl"),
                                ticketDescription = tObj?.optNullableString("description"),
                                isRead = o.optBoolean("isRead", false),
                                createdAt = o.optString("createdAt", "")
                            )
                        )
                    }

                    Result.success(NotificationsPayload(list, unreadCount))
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    suspend fun markNotificationRead(serverUrl: String, token: String, notificationId: String): Result<Boolean> =
        withContext(Dispatchers.IO) {
            try {
                val json = JSONObject().put("isRead", true)
                val request = Request.Builder()
                    .url("$serverUrl/api/notifications/$notificationId")
                    .addHeader("Authorization", "Bearer $token")
                    .patch(json.toString().toRequestBody(JSON_MEDIA_TYPE))
                    .build()

                client.newCall(request).execute().use { response ->
                    Result.success(response.isSuccessful)
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }

    private fun JSONObject.optNullableDouble(key: String): Double? {
        if (!has(key) || isNull(key)) return null
        val v = optDouble(key, Double.NaN)
        return if (v.isNaN() || v.isInfinite()) null else v
    }

    private fun JSONObject.optNullableInt(key: String): Int? {
        if (!has(key) || isNull(key)) return null
        return runCatching { getInt(key) }.getOrNull()
    }

    private fun JSONObject.optNullableLong(key: String): Long? {
        if (!has(key) || isNull(key)) return null
        return runCatching { getLong(key) }.getOrNull()
    }

    fun parseCpeLinkedTicket(o: JSONObject): CpeLinkedTicketData = CpeLinkedTicketData(
        id = o.optString("id"),
        ticketNumber = o.optInt("ticketNumber"),
        title = o.optString("title"),
        status = o.optString("status", "open"),
        reporterName = o.optNullableString("reporterName"),
        pppoeAccount = o.optNullableString("pppoeAccount"),
        ontSerialNumber = o.optNullableString("ontSerialNumber")
    )

    fun parseCpeDevice(o: JSONObject): CpeDeviceData {
        val opt = o.optJSONObject("optical") ?: JSONObject()
        val optical = CpeOpticalData(
            rxPowerDbm = opt.optNullableDouble("rxPowerDbm"),
            txPowerDbm = opt.optNullableDouble("txPowerDbm"),
            oltRxPowerDbm = opt.optNullableDouble("oltRxPowerDbm"),
            temperatureC = opt.optNullableDouble("temperatureC"),
            voltageV = opt.optNullableDouble("voltageV"),
            biasCurrentMa = opt.optNullableDouble("biasCurrentMa"),
            health = opt.optString("health", "unknown"),
            healthLabel = opt.optString("healthLabel", "Belum Terbaca")
        )

        val wanObj = o.optJSONObject("wan") ?: JSONObject()
        val ifacesArr = wanObj.optJSONArray("interfaces") ?: JSONArray()
        val ifaces = (0 until ifacesArr.length()).mapNotNull { idx ->
            val item = ifacesArr.optJSONObject(idx) ?: return@mapNotNull null
            CpeWanInterfaceData(
                name = item.optString("name", "WAN"),
                connectionType = item.optString("connectionType", "PPPoE"),
                status = item.optString("status", "Unknown"),
                pppoeUsername = item.optNullableString("pppoeUsername"),
                ipv4 = item.optNullableString("ipv4"),
                ipv6 = item.optNullableString("ipv6"),
                macAddress = item.optNullableString("macAddress"),
                vlanId = item.optNullableInt("vlanId"),
                uptimeSeconds = item.optNullableLong("uptimeSeconds"),
                path = item.optNullableString("path")
            )
        }
        val wan = CpeWanData(
            pppoeUsername = wanObj.optNullableString("pppoeUsername"),
            connectionType = wanObj.optNullableString("connectionType"),
            status = wanObj.optNullableString("status"),
            ipv4 = wanObj.optNullableString("ipv4"),
            ipv6 = wanObj.optNullableString("ipv6"),
            macAddress = wanObj.optNullableString("macAddress"),
            vlanId = wanObj.optNullableInt("vlanId"),
            gateway = wanObj.optNullableString("gateway"),
            dnsServers = wanObj.optNullableString("dnsServers"),
            uptimeSeconds = wanObj.optNullableLong("uptimeSeconds"),
            interfaces = ifaces
        )

        val ssidsArr = o.optJSONArray("ssids") ?: JSONArray()
        val ssids = (0 until ssidsArr.length()).mapNotNull { idx ->
            val s = ssidsArr.optJSONObject(idx) ?: return@mapNotNull null
            CpeSsidData(
                index = s.optInt("index", idx + 1),
                band = s.optString("band", "WiFi"),
                ssid = s.optString("ssid", "SSID"),
                enabled = s.optBoolean("enabled", true),
                channel = s.optNullableString("channel"),
                standard = s.optNullableString("standard"),
                securityMode = s.optNullableString("securityMode"),
                associatedCount = s.optInt("associatedCount", 0),
                bssid = s.optNullableString("bssid")
            )
        }

        val hostsArr = o.optJSONArray("connectedDevices") ?: JSONArray()
        val hosts = (0 until hostsArr.length()).mapNotNull { idx ->
            val h = hostsArr.optJSONObject(idx) ?: return@mapNotNull null
            CpeConnectedHostData(
                hostName = h.optString("hostName", "Perangkat"),
                ipAddress = h.optNullableString("ipAddress"),
                macAddress = h.optNullableString("macAddress"),
                interfaceType = h.optString("interfaceType", "WiFi"),
                rssiDbm = h.optNullableInt("rssiDbm"),
                active = h.optBoolean("active", true)
            )
        }

        val linked = o.optJSONObject("linkedTicket")?.let { parseCpeLinkedTicket(it) }

        return CpeDeviceData(
            deviceId = o.optString("deviceId"),
            serialNumber = o.optNullableString("serialNumber"),
            manufacturer = o.optNullableString("manufacturer"),
            model = o.optNullableString("model"),
            softwareVersion = o.optNullableString("softwareVersion"),
            online = o.optBoolean("online", false),
            lastInformAt = o.optNullableString("lastInformAt"),
            uptimeSeconds = o.optNullableLong("uptimeSeconds"),
            optical = optical,
            wan = wan,
            ssids = ssids,
            connectedDevices = hosts,
            linkedTicket = linked,
            ponMode = o.optNullableString("ponMode"),
            activeDevicesCount = o.optNullableInt("activeDevicesCount")
        )
    }

    fun parseCpeLookup(raw: String): CpeLookupPayload {
        val json = JSONObject(raw)
        val connObj = json.optJSONObject("connection") ?: JSONObject()
        val connection = CpeConnectionState(
            configured = connObj.optBoolean("configured", false),
            reachable = connObj.optBoolean("reachable", false),
            source = connObj.optString("source", "unconfigured"),
            endpointMasked = connObj.optNullableString("endpointMasked"),
            message = connObj.optString("message", "")
        )
        val devArr = json.optJSONArray("devices") ?: JSONArray()
        val devices = (0 until devArr.length()).mapNotNull { idx ->
            devArr.optJSONObject(idx)?.let { parseCpeDevice(it) }
        }
        val matchArr = json.optJSONArray("matchedTickets") ?: JSONArray()
        val matchedTickets = (0 until matchArr.length()).mapNotNull { idx ->
            matchArr.optJSONObject(idx)?.let { parseCpeLinkedTicket(it) }
        }
        return CpeLookupPayload(
            query = json.optString("query", ""),
            mode = json.optString("mode", "all"),
            connection = connection,
            devices = devices,
            matchedTickets = matchedTickets
        )
    }

    suspend fun lookupCpeDevices(
        serverUrl: String,
        token: String,
        query: String,
        mode: String = "all"
    ): Result<CpeLookupPayload> = withContext(Dispatchers.IO) {
        runCatching {
            val encodedQuery = java.net.URLEncoder.encode(query.trim(), "UTF-8")
            val encodedMode = java.net.URLEncoder.encode(mode.trim(), "UTF-8")
            val request = Request.Builder()
                .url("$serverUrl/api/diagnostics/cpe?q=$encodedQuery&mode=$encodedMode")
                .addHeader("Authorization", "Bearer $token")
                .header("Cache-Control", "no-cache")
                .build()
            parseCpeLookup(jsonResponse(request))
        }
    }

    suspend fun refreshCpeDevice(
        serverUrl: String,
        token: String,
        deviceId: String
    ): Result<CpeRefreshPayload> = withContext(Dispatchers.IO) {
        runCatching {
            val body = JSONObject().put("deviceId", deviceId)
            val request = Request.Builder()
                .url("$serverUrl/api/diagnostics/cpe/refresh")
                .addHeader("Authorization", "Bearer $token")
                .post(body.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            val res = JSONObject(jsonResponse(request))
            CpeRefreshPayload(
                refreshed = res.optBoolean("refreshed", false),
                message = res.optString("message", "Data perangkat diperbarui"),
                device = res.optJSONObject("device")?.let { parseCpeDevice(it) }
            )
        }
    }

    suspend fun executeCpeAction(
        serverUrl: String,
        token: String,
        deviceId: String,
        action: String,
        payload: JSONObject = JSONObject()
    ): Result<CpeActionPayload> = withContext(Dispatchers.IO) {
        runCatching {
            val body = JSONObject()
                .put("deviceId", deviceId)
                .put("action", action)
                .put("payload", payload)
            val request = Request.Builder()
                .url("$serverUrl/api/diagnostics/cpe/action")
                .addHeader("Authorization", "Bearer $token")
                .post(body.toString().toRequestBody(JSON_MEDIA_TYPE))
                .build()
            val res = JSONObject(jsonResponse(request))
            CpeActionPayload(
                executed = res.optBoolean("executed", false),
                queued = res.optBoolean("queued", false),
                message = res.optString("message", "Perintah berhasil dikirim ke ONT"),
                device = res.optJSONObject("device")?.let { parseCpeDevice(it) }
            )
        }
    }

    fun parseOltLookup(raw: String): OltLookupPayload {
        val json = JSONObject(raw)
        val sysArr = json.optJSONArray("systemStatuses") ?: JSONArray()
        val statuses = (0 until sysArr.length()).mapNotNull { idx ->
            val o = sysArr.optJSONObject(idx) ?: return@mapNotNull null
            OltSystemStatusData(
                oltId = o.optString("oltId"),
                oltName = o.optString("oltName", "OLT"),
                host = o.optString("host", ""),
                reachable = o.optBoolean("reachable", false),
                latencyMs = o.optInt("latencyMs", 0),
                sysName = o.optNullableString("sysName"),
                sysDescr = o.optNullableString("sysDescr"),
                uptimeSeconds = o.optNullableLong("uptimeSeconds"),
                detectedVendor = o.optString("detectedVendor", "auto"),
                onuCount = o.optInt("onuCount", 0),
                message = o.optString("message", "")
            )
        }
        val onuArr = json.optJSONArray("onus") ?: JSONArray()
        val onus = (0 until onuArr.length()).mapNotNull { idx ->
            val o = onuArr.optJSONObject(idx) ?: return@mapNotNull null
            OltOnuData(
                index = o.optString("index"),
                oltId = o.optString("oltId"),
                oltName = o.optString("oltName", "OLT"),
                ponPort = o.optString("ponPort", "PON"),
                onuId = o.optString("onuId", ""),
                name = o.optNullableString("name"),
                serialNumber = o.optNullableString("serialNumber"),
                macAddress = o.optNullableString("macAddress"),
                status = o.optString("status", "unknown"),
                statusRaw = o.optNullableString("statusRaw"),
                rxPowerDbm = o.optNullableDouble("rxPowerDbm"),
                txPowerDbm = o.optNullableDouble("txPowerDbm"),
                oltRxPowerDbm = o.optNullableDouble("oltRxPowerDbm"),
                distanceMeters = o.optNullableInt("distanceMeters"),
                lastDownCause = o.optNullableString("lastDownCause"),
                health = o.optString("health", "unknown"),
                healthLabel = o.optString("healthLabel", "Belum Terbaca")
            )
        }
        return OltLookupPayload(
            query = json.optString("query", ""),
            configured = json.optBoolean("configured", false),
            systemStatuses = statuses,
            onus = onus,
            matchedHint = json.optNullableString("matchedHint")
        )
    }

    suspend fun lookupOltOnus(
        serverUrl: String,
        token: String,
        query: String,
        forceRefresh: Boolean = false
    ): Result<OltLookupPayload> = withContext(Dispatchers.IO) {
        runCatching {
            val encodedQuery = java.net.URLEncoder.encode(query.trim(), "UTF-8")
            val refreshFlag = if (forceRefresh) "&refresh=1" else ""
            val request = Request.Builder()
                .url("$serverUrl/api/diagnostics/olt?q=$encodedQuery$refreshFlag")
                .addHeader("Authorization", "Bearer $token")
                .header("Cache-Control", "no-cache")
                .build()
            parseOltLookup(jsonResponse(request))
        }
    }

    suspend fun markAllNotificationsRead(serverUrl: String, token: String): Result<Boolean> =
        withContext(Dispatchers.IO) {
            try {
                val json = JSONObject().put("action", "mark_all_read")
                val request = Request.Builder()
                    .url("$serverUrl/api/notifications")
                    .addHeader("Authorization", "Bearer $token")
                    .post(json.toString().toRequestBody(JSON_MEDIA_TYPE))
                    .build()

                client.newCall(request).execute().use { response ->
                    Result.success(response.isSuccessful)
                }
            } catch (e: Exception) {
                Result.failure(e)
            }
        }
}
