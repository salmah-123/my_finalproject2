const mongoose = require("mongoose");
require("dotenv").config();

// MongoDB Connection
mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017/campus_guard_db")
.then(() => console.log("✅ MongoDB Connected Successfully"))
.catch(err => {
    console.error("❌ MongoDB Connection Error:", err);
    process.exit(1);
});

// ================= SCHEMAS =================

// USER SCHEMA - COMPLETE with all fields used in server.js
const UserSchema = new mongoose.Schema({
    firstName: {
        type: String,
        required: [true, "First name is required"],
        trim: true
    },
    lastName: {
        type: String,
        required: [true, "Last name is required"],
        trim: true
    },
    // ADDED: name field for display purposes (used in dashboard, incidents, etc.)
    name: {
        type: String,
        trim: true
    },
    email: {
        type: String,
        required: [true, "Email is required"],
        unique: true,
        lowercase: true,
        trim: true,
        match: [/^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/, "Please enter a valid email"]
    },
    password: {
        type: String,
        required: [true, "Password is required"],
        minlength: [6, "Password must be at least 6 characters"]
    },
    role: {
        type: String,
        enum: ["admin", "supervisor", "guard", "student"],
        default: "student"
    },
    badgeNumber: {
        type: String,
        unique: true,
        sparse: true
    },
    phoneNumber: {
        type: String,
        match: [/^\+?[1-9]\d{1,14}$/, "Please enter a valid phone number"]
    },
    institution: {
        type: String,
        trim: true
    },
    profileImage: {
        type: String,
        default: "default-avatar.png"
    },
    isActive: {
        type: Boolean,
        default: true
    },
    lastLogin: {
        type: Date
    },
    location: {
        type: {
            type: String,
            enum: ["Point"],
            default: "Point"
        },
        coordinates: {
            type: [Number],
            default: [0, 0]
        },
        lastUpdated: {
            type: Date,
            default: Date.now
        }
    },
    shiftPreferences: {
        preferredShifts: [String],
        maxHoursPerWeek: {
            type: Number,
            default: 40
        }
    },
    emergencyContact: {
        name: String,
        relationship: String,
        phone: String
    },
    
    // ========== NEW SETTINGS FIELDS ==========
    timezone: {
        type: String,
        default: "Africa/Nairobi"
    },
    dateFormat: {
        type: String,
        enum: ["MM/DD/YYYY", "DD/MM/YYYY", "YYYY-MM-DD"],
        default: "MM/DD/YYYY"
    },
    timeFormat: {
        type: String,
        enum: ["12h", "24h"],
        default: "12h"
    },
    firstDayOfWeek: {
        type: String,
        enum: ["sunday", "monday"],
        default: "sunday"
    },
    theme: {
        type: String,
        enum: ["light", "dark", "system"],
        default: "system"
    },
    compactMode: {
        type: Boolean,
        default: false
    },
    reduceAnimations: {
        type: Boolean,
        default: false
    },
    language: {
        type: String,
        enum: ["en", "sw", "fr"],
        default: "en"
    },
    country: {
        type: String,
        default: "KE"
    },
    currency: {
        type: String,
        default: "KES"
    },
    measurement: {
        type: String,
        enum: ["metric", "imperial"],
        default: "metric"
    },
    sessionTimeout: {
        type: Number,
        default: 30
    },
    twoFactorEnabled: {
        type: Boolean,
        default: false
    },
    twoFactorSecret: {
        type: String
    },
    loginAlerts: {
        type: Boolean,
        default: true
    },
    passwordLastChanged: {
        type: Date
    },
    
    // Notification settings
    notifications: {
        email: { type: Boolean, default: true },
        push: { type: Boolean, default: true },
        sms: { type: Boolean, default: false },
        newIncidents: { type: Boolean, default: true },
        incidentUpdates: { type: Boolean, default: true },
        criticalIncidents: { type: Boolean, default: true },
        patrolStart: { type: Boolean, default: true },
        patrolComplete: { type: Boolean, default: true },
        missedCheckpoints: { type: Boolean, default: true },
        upcomingShifts: { type: Boolean, default: true },
        shiftChanges: { type: Boolean, default: true }
    },
    
    // Privacy settings
    privacy: {
        profileVisibility: { 
            type: String, 
            enum: ["public", "team", "private"],
            default: "team"
        },
        locationTracking: { type: Boolean, default: true },
        activityHistory: { type: Boolean, default: true },
        dataSharing: { type: Boolean, default: false },
        marketingEmails: { type: Boolean, default: false }
    },
    
    // Accessibility settings
    accessibility: {
        screenReader: { type: Boolean, default: false },
        highContrast: { type: Boolean, default: false },
        largeText: { type: Boolean, default: false },
        fontSize: { 
            type: String, 
            enum: ["small", "medium", "large", "x-large"],
            default: "medium"
        }
    },
    
    // Integration settings
    integrations: {
        slack: { type: Boolean, default: false },
        telegram: { type: Boolean, default: false },
        outlook: { type: Boolean, default: false },
        google: { type: Boolean, default: false }
    },
    
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * PRE-SAVE MIDDLEWARE - Runs when saving a new document
 * Sets name from firstName and lastName if not provided
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
UserSchema.pre("save", async function() {
    // Set name from firstName and lastName if not provided
    if (!this.name && this.firstName && this.lastName) {
        this.name = `${this.firstName} ${this.lastName}`.trim();
    }
    
    // Update the updatedAt timestamp
    this.updatedAt = Date.now();
    
    // No next() needed - Mongoose waits for async completion
});

/**
 * PRE-FINDONEANDUPDATE MIDDLEWARE - Runs before update operations
 * Handles name field updates when firstName or lastName is updated
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
UserSchema.pre("findOneAndUpdate", async function() {
    const update = this.getUpdate();
    
    // Handle both direct updates and $set operations
    const data = update.$set || update;
    
    // Set name if firstName or lastName is being updated
    if (data.firstName || data.lastName) {
        data.name = `${data.firstName || ""} ${data.lastName || ""}`.trim();
    }
    
    // Always update the updatedAt timestamp
    data.updatedAt = Date.now();
    
    // If using $set, make sure to put it back
    if (update.$set) {
        update.$set = data;
    }
    
    // No next() needed
});

// Create geospatial index
UserSchema.index({ location: "2dsphere" });

// INCIDENT SCHEMA
const IncidentSchema = new mongoose.Schema({
    title: {
        type: String,
        required: [true, "Incident title is required"],
        trim: true
    },
    description: {
        type: String,
        required: [true, "Incident description is required"]
    },
    type: {
        type: String,
        enum: [
            "theft",
            "vandalism",
            "unauthorized_access",
            "fire",
            "medical_emergency",
            "suspicious_activity",
            "accident",
            "assault",
            "harassment",
            "noise_complaint",
            "property_damage",
            "other"
        ],
        required: true
    },
    severity: {
        type: String,
        enum: ["low", "medium", "high", "critical"],
        default: "medium"
    },
    status: {
        type: String,
        enum: ["reported", "acknowledged", "investigating", "in_progress", "resolved", "closed", "false_alarm"],
        default: "reported"
    },
    location: {
        name: {
            type: String,
            required: true
        },
        building: String,
        floor: String,
        room: String,
        coordinates: {
            type: [Number],
            index: "2dsphere"
        }
    },
    reportedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    assignedTo: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    }],
    witnesses: [{
        name: String,
        phone: String,
        email: String,
        statement: String
    }],
    media: [{
        url: String,
        type: {
            type: String,
            enum: ["image", "video", "audio", "document"]
        },
        uploadedAt: {
            type: Date,
            default: Date.now
        }
    }],
    timeline: [{
        status: String,
        comment: String,
        updatedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },
        timestamp: {
            type: Date,
            default: Date.now
        }
    }],
    responseTime: {
        acknowledged: Date,
        arrived: Date,
        resolved: Date
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * INCIDENT PRE-SAVE MIDDLEWARE
 * Updates the updatedAt timestamp before saving
 * 
 * UPDATED: Removed next() callback, using async function
 */
IncidentSchema.pre("save", async function() {
    this.updatedAt = Date.now();
    // No next() needed
});

/**
 * INCIDENT PRE-FINDONEANDUPDATE MIDDLEWARE
 * Updates the updatedAt timestamp on updates
 * 
 * UPDATED: Removed next() callback, using async function
 */
IncidentSchema.pre("findOneAndUpdate", async function() {
    const update = this.getUpdate();
    const data = update.$set || update;
    data.updatedAt = Date.now();
    
    if (update.$set) {
        update.$set = data;
    }
    
    // No next() needed
});

// PATROL SCHEMA
const PatrolSchema = new mongoose.Schema({
    guard: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    supervisor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    },
    shift: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Shift"
    },
    route: {
        name: String,
        waypoints: [{
            location: {
                type: [Number],
                required: true
            },
            name: String,
            order: Number
        }]
    },
    startTime: {
        type: Date,
        required: true
    },
    endTime: Date,
    scheduledEndTime: Date,
    status: {
        type: String,
        enum: ["scheduled", "in_progress", "completed", "interrupted", "cancelled", "missed"],
        default: "scheduled"
    },
    checkpoints: [{
        name: String,
        location: {
            type: [Number],
            required: true
        },
        qrCode: String,
        scannedAt: Date,
        scannedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },
        status: {
            type: String,
            enum: ["pending", "completed", "missed"],
            default: "pending"
        }
    }],
    path: [{
        location: {
            type: [Number],
            required: true
        },
        timestamp: {
            type: Date,
            default: Date.now
        },
        speed: Number,
        accuracy: Number
    }],
    incidents: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: "Incident"
    }],
    notes: String,
    weather: {
        condition: String,
        temperature: Number,
        humidity: Number
    },
    stats: {
        distance: Number,
        duration: Number,
        efficiency: Number,
        coverage: Number
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * PATROL PRE-SAVE MIDDLEWARE
 * 
 * UPDATED: Removed next() callback, using async function
 */
PatrolSchema.pre("save", async function() {
    // Any patrol-specific pre-save logic
    // No next() needed
});

// SHIFT SCHEMA
const ShiftSchema = new mongoose.Schema({
    guard: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    supervisor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    },
    date: {
        type: Date,
        required: true
    },
    startTime: {
        type: String,
        required: true
    },
    endTime: {
        type: String,
        required: true
    },
    zone: {
        type: String,
        enum: ["main_gate", "hostels", "academic", "perimeter", "parking", "admin"],
        required: true
    },
    status: {
        type: String,
        enum: ["scheduled", "in_progress", "completed", "missed", "cancelled"],
        default: "scheduled"
    },
    checkIn: {
        time: Date,
        location: [Number],
        method: {
            type: String,
            enum: ["biometric", "qr", "manual"]
        }
    },
    checkOut: {
        time: Date,
        location: [Number],
        method: {
            type: String,
            enum: ["biometric", "qr", "manual"]
        }
    },
    overtime: {
        type: Number,
        default: 0
    },
    notes: String,
    createdAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * SHIFT PRE-SAVE MIDDLEWARE
 * 
 * UPDATED: Removed next() callback, using async function
 */
ShiftSchema.pre("save", async function() {
    // Any shift-specific pre-save logic
    // No next() needed
});

// ATTENDANCE SCHEMA
const AttendanceSchema = new mongoose.Schema({
    guard: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    date: {
        type: Date,
        required: true
    },
    checkIn: {
        time: Date,
        location: [Number],
        method: {
            type: String,
            enum: ["fingerprint", "face", "qr", "nfc", "manual"],
            required: true
        },
        verifiedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },
        photo: String
    },
    checkOut: {
        time: Date,
        location: [Number],
        method: {
            type: String,
            enum: ["fingerprint", "face", "qr", "nfc", "manual"]
        },
        verifiedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },
        photo: String
    },
    status: {
        type: String,
        enum: ["present", "absent", "late", "early_departure", "half_day"],
        default: "present"
    },
    workingHours: Number,
    overtime: Number,
    notes: String,
    createdAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * ATTENDANCE PRE-SAVE MIDDLEWARE
 * Calculates working hours automatically
 * 
 * UPDATED: Removed next() callback, using async function
 */
AttendanceSchema.pre("save", async function() {
    if (this.checkIn?.time && this.checkOut?.time) {
        const hours = (this.checkOut.time - this.checkIn.time) / (1000 * 60 * 60);
        this.workingHours = Math.round(hours * 10) / 10;
    }
    // No next() needed
});

// NOTIFICATION SCHEMA
const NotificationSchema = new mongoose.Schema({
    recipient: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    type: {
        type: String,
        enum: ["alert", "reminder", "info", "warning", "emergency"],
        required: true
    },
    title: {
        type: String,
        required: true
    },
    message: {
        type: String,
        required: true
    },
    relatedTo: {
        model: {
            type: String,
            enum: ["Incident", "Patrol", "Shift", "User", "SupportTicket", "ApiKey", "Webhook"]
        },
        id: mongoose.Schema.Types.ObjectId
    },
    read: {
        type: Boolean,
        default: false
    },
    readAt: Date,
    priority: {
        type: String,
        enum: ["low", "medium", "high", "urgent"],
        default: "medium"
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// CHECKPOINT SCHEMA
const CheckpointSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true
    },
    code: {
        type: String,
        required: true,
        unique: true
    },
    location: {
        type: [Number],
        required: true,
        index: "2dsphere"
    },
    zone: {
        type: String,
        enum: ["main_gate", "hostels", "academic", "perimeter", "parking", "admin"],
        required: true
    },
    type: {
        type: String,
        enum: ["qr", "nfc", "manual"],
        default: "qr"
    },
    qrCode: String,
    nfcTag: String,
    description: String,
    instructions: String,
    isActive: {
        type: Boolean,
        default: true
    },
    lastScanned: Date,
    lastScannedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * CHECKPOINT PRE-SAVE MIDDLEWARE
 * Ensures code is always uppercase
 * 
 * UPDATED: Removed next() callback, using async function
 */
CheckpointSchema.pre("save", async function() {
    if (this.code) {
        this.code = this.code.toUpperCase();
    }
    if (this.qrCode) {
        this.qrCode = this.qrCode.toUpperCase();
    }
    if (this.nfcTag) {
        this.nfcTag = this.nfcTag.toUpperCase();
    }
    // No next() needed
});

// REPORT SCHEMA
const ReportSchema = new mongoose.Schema({
    title: {
        type: String,
        required: true
    },
    type: {
        type: String,
        enum: ["incident_summary", "patrol_report", "attendance_report", "shift_report", "custom", "backup"],
        required: true
    },
    generatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    dateRange: {
        start: Date,
        end: Date
    },
    data: mongoose.Schema.Types.Mixed,
    format: {
        type: String,
        enum: ["pdf", "excel", "csv", "json"],
        default: "pdf"
    },
    fileUrl: String,
    status: {
        type: String,
        enum: ["pending", "generating", "completed", "failed"],
        default: "pending"
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// AUDIT LOG SCHEMA
const AuditLogSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    action: {
        type: String,
        required: true
    },
    category: {
        type: String,
        enum: ["auth", "incident", "patrol", "shift", "user", "system", "api", "webhook", "backup"],
        required: true
    },
    description: String,
    ipAddress: String,
    userAgent: String,
    changes: mongoose.Schema.Types.Mixed,
    targetId: mongoose.Schema.Types.ObjectId,
    targetModel: String,
    status: {
        type: String,
        enum: ["success", "failure", "pending"],
        default: "success"
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// ================= NEW SCHEMAS =================

// API KEY SCHEMA
const ApiKeySchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    name: {
        type: String,
        required: [true, "Key name is required"],
        trim: true
    },
    key: {
        type: String,
        required: true,
        unique: true
    },
    permissions: [{
        type: String,
        enum: ["read", "write", "delete", "admin"],
        default: ["read"]
    }],
    lastUsed: {
        type: Date
    },
    expiresAt: {
        type: Date
    },
    isActive: {
        type: Boolean,
        default: true
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * API KEY PRE-SAVE MIDDLEWARE
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
ApiKeySchema.pre("save", async function() {
    this.updatedAt = Date.now();
    // No next() needed
});

/**
 * API KEY PRE-FINDONEANDUPDATE MIDDLEWARE
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
ApiKeySchema.pre("findOneAndUpdate", async function() {
    const update = this.getUpdate();
    const data = update.$set || update;
    data.updatedAt = Date.now();
    if (update.$set) update.$set = data;
    // No next() needed
});

// WEBHOOK SCHEMA
const WebhookSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    url: {
        type: String,
        required: [true, "Webhook URL is required"],
        trim: true
    },
    events: [{
        type: String,
        enum: [
            "incident.created", "incident.updated", "incident.resolved",
            "patrol.started", "patrol.completed", "patrol.interrupted",
            "shift.assigned", "shift.reminder", "shift.completed",
            "user.login", "user.logout",
            "test"
        ],
        required: true
    }],
    secret: {
        type: String
    },
    lastTriggered: {
        type: Date
    },
    lastResponse: {
        status: Number,
        message: String,
        timestamp: Date
    },
    isActive: {
        type: Boolean,
        default: true
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * WEBHOOK PRE-SAVE MIDDLEWARE
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
WebhookSchema.pre("save", async function() {
    this.updatedAt = Date.now();
    // No next() needed
});

/**
 * WEBHOOK PRE-FINDONEANDUPDATE MIDDLEWARE
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
WebhookSchema.pre("findOneAndUpdate", async function() {
    const update = this.getUpdate();
    const data = update.$set || update;
    data.updatedAt = Date.now();
    if (update.$set) update.$set = data;
    // No next() needed
});

// BACKUP SCHEMA
const BackupSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    name: {
        type: String,
        required: [true, "Backup name is required"],
        trim: true
    },
    type: {
        type: String,
        enum: ["manual", "scheduled", "automatic"],
        default: "manual"
    },
    data: {
        type: mongoose.Schema.Types.Mixed,
        required: true
    },
    size: {
        type: Number, // in bytes
        required: true
    },
    fileUrl: String,
    status: {
        type: String,
        enum: ["completed", "failed", "in_progress"],
        default: "completed"
    },
    metadata: {
        version: String,
        includes: [String],
        notes: String
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

// SUPPORT TICKET SCHEMA
const SupportTicketSchema = new mongoose.Schema({
    ticketId: {
        type: String,
        required: true,
        unique: true
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: true
    },
    assignedTo: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    },
    subject: {
        type: String,
        required: [true, "Subject is required"],
        trim: true
    },
    description: {
        type: String,
        required: [true, "Description is required"]
    },
    category: {
        type: String,
        enum: ["technical", "account", "billing", "feature", "incident", "other"],
        required: true
    },
    priority: {
        type: String,
        enum: ["low", "medium", "high", "urgent"],
        default: "medium"
    },
    status: {
        type: String,
        enum: ["open", "in-progress", "resolved", "closed"],
        default: "open"
    },
    attachments: [{
        filename: String,
        path: String,
        size: Number
    }],
    messages: [{
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User"
        },
        text: String,
        attachments: [String],
        createdAt: {
            type: Date,
            default: Date.now
        }
    }],
    relatedTo: {
        model: {
            type: String,
            enum: ["Incident", "Patrol", "Shift", "User"]
        },
        id: mongoose.Schema.Types.ObjectId
    },
    resolvedAt: Date,
    closedAt: Date,
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

/**
 * SUPPORT TICKET PRE-SAVE MIDDLEWARE
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
SupportTicketSchema.pre("save", async function() {
    this.updatedAt = Date.now();
    // No next() needed
});

/**
 * SUPPORT TICKET PRE-FINDONEANDUPDATE MIDDLEWARE
 * Updates the updatedAt timestamp
 * 
 * UPDATED: Removed next() callback, using async function
 */
SupportTicketSchema.pre("findOneAndUpdate", async function() {
    const update = this.getUpdate();
    const data = update.$set || update;
    data.updatedAt = Date.now();
    if (update.$set) update.$set = data;
    // No next() needed
});

// ================= MODELS =================

const User = mongoose.model("User", UserSchema);
const Incident = mongoose.model("Incident", IncidentSchema);
const Patrol = mongoose.model("Patrol", PatrolSchema);
const Shift = mongoose.model("Shift", ShiftSchema);
const Attendance = mongoose.model("Attendance", AttendanceSchema);
const Notification = mongoose.model("Notification", NotificationSchema);
const Checkpoint = mongoose.model("Checkpoint", CheckpointSchema);
const Report = mongoose.model("Report", ReportSchema);
const AuditLog = mongoose.model("AuditLog", AuditLogSchema);

// NEW MODELS
const ApiKey = mongoose.model("ApiKey", ApiKeySchema);
const Webhook = mongoose.model("Webhook", WebhookSchema);
const Backup = mongoose.model("Backup", BackupSchema);
const SupportTicket = mongoose.model("SupportTicket", SupportTicketSchema);

// ================= EXPORT MODELS =================

module.exports = {
    // Connection
    mongoose,
    
    // Models
    User,
    Incident,
    Patrol,
    Shift,
    Attendance,
    Notification,
    Checkpoint,
    Report,
    AuditLog,
    
    // NEW MODELS
    ApiKey,
    Webhook,
    Backup,
    SupportTicket,
    
    // Helper function to check connection status
    isConnected: () => mongoose.connection.readyState === 1,
    
    // Helper function to disconnect (useful for testing)
    disconnect: async () => {
        await mongoose.disconnect();
        console.log("🔌 MongoDB Disconnected");
    },
    
    // Helper function to get model by name (useful for dynamic references)
    getModel: (name) => {
        const models = {
            User, Incident, Patrol, Shift, Attendance, Notification, Checkpoint, Report, AuditLog,
            ApiKey, Webhook, Backup, SupportTicket
        };
        return models[name];
    }
};

// ================= INDEXES =================

// Create indexes for better query performance
async function createIndexes() {
    try {
        console.log("📊 Creating database indexes...");
        
        // User indexes
        await User.collection.createIndex({ email: 1 }, { unique: true });
        await User.collection.createIndex({ role: 1 });
        await User.collection.createIndex({ isActive: 1 });
        await User.collection.createIndex({ badgeNumber: 1 }, { unique: true, sparse: true });
        
        // Incident indexes
        await Incident.collection.createIndex({ status: 1 });
        await Incident.collection.createIndex({ severity: 1 });
        await Incident.collection.createIndex({ createdAt: -1 });
        await Incident.collection.createIndex({ reportedBy: 1 });
        await Incident.collection.createIndex({ "location.coordinates": "2dsphere" });
        
        // Patrol indexes
        await Patrol.collection.createIndex({ guard: 1 });
        await Patrol.collection.createIndex({ status: 1 });
        await Patrol.collection.createIndex({ startTime: -1 });
        await Patrol.collection.createIndex({ "checkpoints.status": 1 });
        
        // Shift indexes
        await Shift.collection.createIndex({ guard: 1 });
        await Shift.collection.createIndex({ date: 1 });
        await Shift.collection.createIndex({ status: 1 });
        await Shift.collection.createIndex({ zone: 1 });
        
        // Attendance indexes
        await Attendance.collection.createIndex({ guard: 1 });
        await Attendance.collection.createIndex({ date: -1 });
        await Attendance.collection.createIndex({ status: 1 });
        
        // Notification indexes
        await Notification.collection.createIndex({ recipient: 1 });
        await Notification.collection.createIndex({ read: 1 });
        await Notification.collection.createIndex({ createdAt: -1 });
        await Notification.collection.createIndex({ priority: 1 });
        
        // Checkpoint indexes
        await Checkpoint.collection.createIndex({ code: 1 }, { unique: true });
        await Checkpoint.collection.createIndex({ zone: 1 });
        await Checkpoint.collection.createIndex({ location: "2dsphere" });
        await Checkpoint.collection.createIndex({ isActive: 1 });
        
        // Audit log indexes
        await AuditLog.collection.createIndex({ user: 1 });
        await AuditLog.collection.createIndex({ createdAt: -1 });
        await AuditLog.collection.createIndex({ category: 1 });
        await AuditLog.collection.createIndex({ action: 1 });
        
        // NEW INDEXES
        
        // ApiKey indexes
        await ApiKey.collection.createIndex({ user: 1 });
        await ApiKey.collection.createIndex({ key: 1 }, { unique: true });
        await ApiKey.collection.createIndex({ expiresAt: 1 });
        await ApiKey.collection.createIndex({ isActive: 1 });
        
        // Webhook indexes
        await Webhook.collection.createIndex({ user: 1 });
        await Webhook.collection.createIndex({ isActive: 1 });
        await Webhook.collection.createIndex({ events: 1 });
        
        // Backup indexes
        await Backup.collection.createIndex({ user: 1 });
        await Backup.collection.createIndex({ createdAt: -1 });
        await Backup.collection.createIndex({ type: 1 });
        
        // SupportTicket indexes
        await SupportTicket.collection.createIndex({ ticketId: 1 }, { unique: true });
        await SupportTicket.collection.createIndex({ createdBy: 1 });
        await SupportTicket.collection.createIndex({ assignedTo: 1 });
        await SupportTicket.collection.createIndex({ status: 1 });
        await SupportTicket.collection.createIndex({ priority: 1 });
        await SupportTicket.collection.createIndex({ createdAt: -1 });
        
        console.log("✅ Database indexes created successfully");
    } catch (error) {
        console.error("❌ Error creating indexes:", error);
    }
}

// Run createIndexes in production (or development if explicitly enabled)
if (process.env.NODE_ENV === "production" || process.env.CREATE_INDEXES === "true") {
    createIndexes();
}

// Handle connection events
mongoose.connection.on("error", (err) => {
    console.error("❌ MongoDB connection error:", err);
});

mongoose.connection.on("disconnected", () => {
    console.log("🔌 MongoDB disconnected");
});

mongoose.connection.on("reconnected", () => {
    console.log("🔄 MongoDB reconnected");
});

// Graceful shutdown
process.on("SIGINT", async () => {
    await mongoose.connection.close();
    console.log("🔌 MongoDB connection closed due to app termination");
    process.exit(0);
});

process.on("SIGTERM", async () => {
    await mongoose.connection.close();
    console.log("🔌 MongoDB connection closed due to app termination");
    process.exit(0);
});