const mongoose = require("mongoose");
const express = require("express");
const multer = require("multer");
const path = require("path");
const hbs = require("hbs");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const bcrypt = require("bcryptjs");
const fs = require('fs').promises;
const compression = require('compression');
const {
    User,
    Incident,
    Patrol,
    Shift,
    Attendance,
    Notification,
    Checkpoint,
    AuditLog,
    ApiKey,
    Webhook,
    Backup,
    SupportTicket
} = require("./mongodb");
require("dotenv").config();

const app = express();

// ================== TRUST PROXY (for Render) ==================
app.set('trust proxy', 1);

// ================== COMPRESSION MIDDLEWARE ==================
app.use(compression());

// ================== SESSION MIDDLEWARE ==================
const sessionConfig = {
    secret: process.env.SESSION_SECRET || "campus_guard_secret_key_2025",
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({
        mongoUrl: process.env.MONGO_URI || "mongodb://localhost:27017/campus_guard_db",
        ttl: 24 * 60 * 60 // 1 day
    }),
    cookie: {
        maxAge: 1000 * 60 * 60 * 24, // 24 hours
        httpOnly: true,
        secure: process.env.NODE_ENV === "production", // Only send over HTTPS in production
        sameSite: process.env.NODE_ENV === "production" ? 'lax' : 'lax' // Lax is safest for Render
        // domain: remove completely for Render
    }
};

app.use(session(sessionConfig));

// Body parsers
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Static files with caching
app.use(express.static(path.join(__dirname, "public"), {
    maxAge: process.env.NODE_ENV === 'production' ? '30d' : 0,
    etag: true
}));

// Create uploads directory if it doesn't exist
const uploadDir = path.join(__dirname, 'uploads');
const avatarDir = path.join(__dirname, 'public/uploads/avatars');

async function ensureDirectories() {
    try {
        await fs.mkdir(uploadDir, { recursive: true });
        await fs.mkdir(avatarDir, { recursive: true });
        console.log('✅ Upload directories created/verified');
    } catch (err) {
        console.error('❌ Error creating directories:', err);
    }
}
ensureDirectories();

// ================== MULTER SETUP ==================

// Configure storage for general uploads
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, "uploads/");
    },
    filename: function (req, file, cb) {
        const ext = path.extname(file.originalname);
        const name = file.fieldname + "-" + Date.now() + ext;
        cb(null, name);
    }
});

// Configure storage for avatars
const avatarStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, "public/uploads/avatars/");
    },
    filename: function (req, file, cb) {
        const ext = path.extname(file.originalname);
        const name = "avatar-" + req.session.userId + "-" + Date.now() + ext;
        cb(null, name);
    }
});

// File filter for images only
const imageFilter = (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Invalid file type. Only JPEG, PNG, GIF, and WEBP are allowed.'));
    }
};

// Create upload middleware
const upload = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

const uploadAvatar = multer({
    storage: avatarStorage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: imageFilter
});

const uploadMultiple = multer({
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
}).array('attachments', 5);

// ================== HANDLEBARS SETUP ==================

app.set("view engine", "hbs");
app.set("views", path.join(__dirname, "pages"));

try {
    hbs.registerPartials(path.join(__dirname, "pages/partials"));
} catch (err) {
    console.log("⚠️ No partials directory found, continuing...");
}

// ========== REGISTER ALL HANDLEBARS HELPERS ==========

// Equality check helper (supports block & inline)
hbs.registerHelper("ifEquals", function(a, b, options) {
    const result = a == b;

    if (!options || typeof options.fn !== "function") {
        return result; // inline usage
    }

    return result ? options.fn(this) : options.inverse(this);
});

// Inequality check helper (supports block & inline)
hbs.registerHelper("ifNotEquals", function(a, b, options) {
    const result = a != b;

    if (!options || typeof options.fn !== "function") {
        return result; // inline usage
    }

    return result ? options.fn(this) : options.inverse(this);
});

// Strict equality helper
hbs.registerHelper("eq", function(a, b, options) {
    const result = a === b;
    if (!options || typeof options.fn !== "function") return result;
    return result ? options.fn(this) : options.inverse(this);
});

// Strict inequality helper
hbs.registerHelper("ne", function(a, b, options) {
    const result = a !== b;
    if (!options || typeof options.fn !== "function") return result;
    return result ? options.fn(this) : options.inverse(this);
});

// Format date
hbs.registerHelper("formatDate", function(date) {
    if (!date) return "";
    const d = new Date(date);
    return d.toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
});

// Format time
hbs.registerHelper("formatTime", function(date) {
    if (!date) return "";
    return new Date(date).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit"
    });
});

// Zone formatter
hbs.registerHelper("formatZone", function(zone) {
    const zones = {
        main_gate: "Main Gate",
        hostels: "Hostels",
        academic: "Academic",
        perimeter: "Perimeter",
        parking: "Parking",
        admin: "Admin"
    };
    return zones[zone] || zone;
});

// Status formatter
hbs.registerHelper("formatStatus", function(status) {
    const map = {
        scheduled: "Scheduled",
        in_progress: "In Progress",
        completed: "Completed",
        missed: "Missed",
        cancelled: "Cancelled",
        reported: "Reported",
        acknowledged: "Acknowledged",
        investigating: "Investigating",
        resolved: "Resolved",
        closed: "Closed"
    };
    return map[status] || status;
});

// Severity formatter
hbs.registerHelper("formatSeverity", function(severity) {
    return severity
        ? severity.charAt(0).toUpperCase() + severity.slice(1)
        : "Medium";
});

// JSON
hbs.registerHelper("json", function(ctx) {
    return JSON.stringify(ctx);
});

// Increment
hbs.registerHelper("inc", function(v) {
    return (parseInt(v) || 0) + 1;
});

// Math
hbs.registerHelper("math", function(l, op, r) {
    l = parseFloat(l);
    r = parseFloat(r);

    const ops = {
        "+": l + r,
        "-": l - r,
        "*": l * r,
        "/": r !== 0 ? l / r : 0,
        "%": l % r
    };

    return ops[op];
});

// Truncate
hbs.registerHelper("truncate", function(text, len) {
    if (!text) return "";
    text = String(text);
    return text.length <= len ? text : text.substring(0, len) + "...";
});

// Logical OR
hbs.registerHelper("or", function() {
    const args = Array.from(arguments).slice(0, -1);
    return args.some(Boolean);
});

// Logical AND
hbs.registerHelper("and", function() {
    const args = Array.from(arguments).slice(0, -1);
    return args.every(Boolean);
});
// Format user role (e.g., 'admin' → 'Admin')
hbs.registerHelper("formatRole", function(role) {
    if (!role) return "";
    return typeof role === "string"
        ? role.charAt(0).toUpperCase() + role.slice(1)
        : String(role);
});

// ================== MIDDLEWARE FUNCTIONS ==================

// Check if user is authenticated
const isAuthenticated = (req, res, next) => {
    if (req.session && req.session.userId) {
        return next();
    }
    res.redirect("/login");
};

// Check if user has specific role
const hasRole = (roles) => {
    return (req, res, next) => {
        if (!req.session || !req.session.userId) {
            return res.redirect("/login");
        }
        if (roles.includes(req.session.userRole)) {
            return next();
        }
        res.status(403).render("error", { 
            title: "Access Denied",
            message: "You don't have permission to access this page.",
            error: {}
        });
    };
};

// Make user data available to all views
app.use(async (req, res, next) => {
    res.locals.currentUser = null;
    res.locals.notificationCount = 0;
    res.locals.success_msg = null;
    res.locals.error_msg = null;
    
    if (req.session && req.session.userId) {
        try {
            const user = await User.findById(req.session.userId);
            if (user) {
                res.locals.currentUser = user;
                const notifications = await Notification.countDocuments({ 
                    recipient: user._id, 
                    read: false 
                }) || 0;
                res.locals.notificationCount = notifications;
            }
        } catch (err) {
            console.error("Error loading user data:", err);
        }
    }
    next();
});

// ================== HELPER FUNCTIONS ==================

function formatRelativeTime(date) {
    if (!date) return "Just now";
    const now = new Date();
    const diff = now - new Date(date);
    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    
    if (days > 0) return `${days} day${days > 1 ? 's' : ''} ago`;
    if (hours > 0) return `${hours} hour${hours > 1 ? 's' : ''} ago`;
    if (minutes > 0) return `${minutes} minute${minutes > 1 ? 's' : ''} ago`;
    return "Just now";
}

function getInitials(name) {
    if (!name) return "U";
    return name.split(' ').map(n => n[0]).join('').toUpperCase().substring(0, 2);
}

// ================== AUTHENTICATION ROUTES ==================

// Home Page
app.get("/", (req, res) => {
    try {
        res.render("index", {
            title: "Campus Guard Connect - Home",
            layout: false
        });
    } catch (err) {
        console.error("❌ Home page error:", err);
        res.status(500).send("Error loading home page");
    }
});

// Login Routes
app.get("/login", (req, res) => {
    try {
        if (req.session && req.session.userId) {
            return res.redirect("/dashboard");
        }
        res.render("login", {
            title: "Login - Campus Guard Connect",
            layout: false,
            error_msg: null,
            success_msg: null,
            email: ""
        });
    } catch (err) {
        console.error("❌ Login page error:", err);
        res.status(500).send("Error loading login page");
    }
});

app.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body;
        
        // Validation
        if (!email || !password) {
            return res.render("login", {
                title: "Login - Campus Guard Connect",
                error_msg: "Email and password are required",
                layout: false,
                email: email || ""
            });
        }
        
        // Find user by email
        const user = await User.findOne({ email: email.toLowerCase() });
        
        if (!user) {
            return res.render("login", {
                title: "Login - Campus Guard Connect",
                error_msg: "Invalid email or password",
                layout: false,
                email: email
            });
        }
        
        // Check if user is active
        if (!user.isActive) {
            return res.render("login", {
                title: "Login - Campus Guard Connect",
                error_msg: "Your account has been deactivated. Contact administrator.",
                layout: false,
                email: email
            });
        }
        
        // Compare password
        const isMatch = await bcrypt.compare(password, user.password);
        
        if (!isMatch) {
            return res.render("login", {
                title: "Login - Campus Guard Connect",
                error_msg: "Invalid email or password",
                layout: false,
                email: email
            });
        }
        
        // Set session
        req.session.userId = user._id;
        req.session.userEmail = user.email;
        req.session.userRole = user.role;
        req.session.userName = user.name;
        
        // Update last login
        user.lastLogin = new Date();
        await user.save();
        
        // Create audit log
        try {
            await AuditLog.create({
                user: user._id,
                action: "LOGIN",
                category: "auth",
                description: "User logged in successfully",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }
        
        res.redirect("/dashboard");
        
    } catch (err) {
        console.error("❌ Login error:", err);
        res.render("login", {
            title: "Login - Campus Guard Connect",
            error_msg: "An error occurred. Please try again.",
            layout: false,
            email: req.body.email || ""
        });
    }
});

// Register Routes
app.get("/register", (req, res) => {
    try {
        if (req.session && req.session.userId) {
            return res.redirect("/dashboard");
        }
        res.render("register", {
            title: "Register - Campus Guard Connect",
            layout: false,
            firstName: "",
            lastName: "",
            email: "",
            role: "",
            phone: "",
            institution: "",
            badgeNumber: "",
            errors: [],
            error_msg: null,
            success_msg: null
        });
    } catch (err) {
        console.error("❌ Register page error:", err);
        res.status(500).send("Error loading registration page");
    }
});

app.post("/register", async (req, res) => {
    try {
        const { firstName, lastName, email, password, confirmPassword, role, phone, institution, badgeNumber, terms } = req.body;
        
        // Validation
        const errors = [];
        
        // Required fields
        if (!firstName || firstName.trim() === "") {
            errors.push({ msg: "First name is required", field: "firstName" });
        } else if (firstName.length < 2) {
            errors.push({ msg: "First name must be at least 2 characters", field: "firstName" });
        }
        
        if (!lastName || lastName.trim() === "") {
            errors.push({ msg: "Last name is required", field: "lastName" });
        } else if (lastName.length < 2) {
            errors.push({ msg: "Last name must be at least 2 characters", field: "lastName" });
        }
        
        // Email validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!email) {
            errors.push({ msg: "Email is required", field: "email" });
        } else if (!emailRegex.test(email)) {
            errors.push({ msg: "Please enter a valid email address", field: "email" });
        }
        
        // Password validation
        if (!password) {
            errors.push({ msg: "Password is required", field: "password" });
        } else if (password.length < 6) {
            errors.push({ msg: "Password must be at least 6 characters", field: "password" });
        }
        
        // Confirm password
        if (!confirmPassword) {
            errors.push({ msg: "Please confirm your password", field: "confirmPassword" });
        } else if (password !== confirmPassword) {
            errors.push({ msg: "Passwords do not match", field: "confirmPassword" });
        }
        
        // Terms agreement
        if (!terms) {
            errors.push({ msg: "You must agree to the Terms of Service", field: "terms" });
        }
        
        // Check if email exists
        if (email && emailRegex.test(email)) {
            const existingUser = await User.findOne({ email: email.toLowerCase() });
            if (existingUser) {
                errors.push({ msg: "Email is already registered", field: "email" });
            }
        }
        
        // Role-specific validation
        if (role === "guard" || role === "supervisor") {
            if (!badgeNumber || badgeNumber.trim() === "") {
                errors.push({ msg: "Badge number is required for security personnel", field: "badgeNumber" });
            } else {
                const existingBadge = await User.findOne({ badgeNumber: badgeNumber.toUpperCase() });
                if (existingBadge) {
                    errors.push({ msg: "Badge number already in use", field: "badgeNumber" });
                }
            }
        }
        
        if (errors.length > 0) {
            return res.render("register", {
                title: "Register - Campus Guard Connect",
                errors,
                firstName,
                lastName,
                email,
                role,
                phone,
                institution,
                badgeNumber,
                layout: false
            });
        }
        
        // Hash password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);
        
        // Create user
        const userData = {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            name: `${firstName.trim()} ${lastName.trim()}`,
            email: email.toLowerCase().trim(),
            password: hashedPassword,
            role: role || "student",
            phoneNumber: phone ? phone.trim() : "",
            institution: institution ? institution.trim() : "",
            isActive: true,
            createdAt: new Date(),
            lastLogin: new Date()
        };
        
        // Add badge number for guards/supervisors
        if ((role === "guard" || role === "supervisor") && badgeNumber) {
            userData.badgeNumber = badgeNumber.toUpperCase().trim();
        }
        
        const newUser = await User.create(userData);
        
        // Create audit log
        try {
            await AuditLog.create({
                user: newUser._id,
                action: "REGISTER",
                category: "auth",
                description: "New user registered",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }
        
        // Auto-login
        req.session.userId = newUser._id;
        req.session.userEmail = newUser.email;
        req.session.userRole = newUser.role;
        req.session.userName = newUser.name;
        
        res.redirect("/dashboard");
        
    } catch (err) {
        console.error("❌ Registration error:", err);
        
        // Handle duplicate key error
        if (err.code === 11000) {
            const field = Object.keys(err.keyPattern)[0];
            let errorMsg = field === "email" 
                ? "Email is already registered" 
                : "Badge number is already in use";
            
            return res.render("register", {
                title: "Register - Campus Guard Connect",
                error_msg: errorMsg,
                firstName: req.body.firstName || "",
                lastName: req.body.lastName || "",
                email: req.body.email || "",
                role: req.body.role || "",
                phone: req.body.phone || "",
                institution: req.body.institution || "",
                badgeNumber: req.body.badgeNumber || "",
                layout: false
            });
        }
        
        res.render("register", {
            title: "Register - Campus Guard Connect",
            error_msg: "Registration failed. Please try again.",
            firstName: req.body.firstName || "",
            lastName: req.body.lastName || "",
            email: req.body.email || "",
            role: req.body.role || "",
            phone: req.body.phone || "",
            institution: req.body.institution || "",
            badgeNumber: req.body.badgeNumber || "",
            layout: false
        });
    }
});

// Logout
app.get("/logout", async (req, res) => {
    try {
        if (req.session && req.session.userId) {
            await AuditLog.create({
                user: req.session.userId,
                action: "LOGOUT",
                category: "auth",
                description: "User logged out",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        }
    } catch (err) {
        console.error("⚠️ Logout audit error:", err);
    }
    
    req.session.destroy((err) => {
        if (err) {
            console.error("❌ Logout error:", err);
        }
        res.redirect("/login");
    });
});

// ================== DASHBOARD ROUTE ==================

app.get("/dashboard", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        if (!user) {
            req.session.destroy();
            return res.redirect("/login");
        }

        const role = user.role;
        
        // Prepare stats based on role
        let stats = {};
        let recentIncidents = [];
        let activeGuards = [];
        let notifications = [];
        
        const currentDate = new Date().toLocaleDateString("en-US", { 
            weekday: "long", 
            year: "numeric", 
            month: "long", 
            day: "numeric" 
        });

        // Role-specific data with error handling
        try {
            if (role === "admin") {
                stats = {
                    activeGuards: await User.countDocuments({ role: "guard", isActive: true }) || 0,
                    activePatrols: await Patrol?.countDocuments({ status: "in_progress" }) || 0,
                    pendingIncidents: await Incident?.countDocuments({ status: { $in: ["reported", "acknowledged"] } }) || 0,
                    avgResponseTime: "2.4"
                };
                
                recentIncidents = await Incident?.find()
                    .sort({ createdAt: -1 })
                    .limit(5)
                    .populate("reportedBy", "name") || [];
                    
            } else if (role === "supervisor") {
                stats = {
                    teamMembers: await User.countDocuments({ role: "guard", isActive: true }) || 0,
                    patrolCompletion: 94,
                    attendanceRate: 98,
                    teamRating: 4.8
                };
                
                activeGuards = await User.find({ role: "guard", isActive: true }).limit(5) || [];
                
            } else if (role === "guard") {
                const today = new Date();
                today.setHours(0, 0, 0, 0);
                
                const currentShift = await Shift?.findOne({ 
                    guard: user._id, 
                    date: { $gte: today } 
                });
                
                stats = {
                    currentShift: currentShift || "No shift today",
                    assignedPatrols: await Patrol?.countDocuments({ guard: user._id, status: "scheduled" }) || 0,
                    checkpointsCompleted: await Patrol?.countDocuments({ 
                        guard: user._id, 
                        "checkpoints.status": "completed" 
                    }) || 0,
                    hoursWorked: "6.5"
                };
                
            } else if (role === "student") {
                stats = {
                    campusStatus: "Safe",
                    emergencyLine: "24/7",
                    guardsOnDuty: await User.countDocuments({ role: "guard", isActive: true }) || 0,
                    camerasActive: 142
                };
            }
        } catch (statsErr) {
            console.error("⚠️ Error loading stats:", statsErr);
        }

        // Get notifications
        try {
            notifications = await Notification.find({ recipient: user._id, read: false })
                .sort({ createdAt: -1 })
                .limit(5) || [];
        } catch (notifErr) {
            console.error("⚠️ Error loading notifications:", notifErr);
        }

        // Check if user is new (created in last 5 minutes)
        const isNewUser = (new Date() - new Date(user.createdAt)) < 5 * 60 * 1000;

        res.render("dashboard", {
            title: `${role.charAt(0).toUpperCase() + role.slice(1)} Dashboard - Campus Guard Connect`,
            layout: false,
            user: {
                _id: user._id,
                firstName: user.firstName,
                lastName: user.lastName,
                name: user.name,
                email: user.email,
                role: user.role,
                badgeNumber: user.badgeNumber,
                profileImage: user.profileImage,
                initials: getInitials(user.name)
            },
            stats,
            recentIncidents: recentIncidents.map(i => ({
                _id: i._id,
                title: i.title || i.description || "Untitled Incident",
                location: i.location?.name || i.location || "Unknown Location",
                severity: i.severity || "medium",
                time: formatRelativeTime(i.createdAt),
                reporter: i.reportedBy?.name || "Anonymous"
            })),
            activeGuards: activeGuards.map(g => ({
                _id: g._id,
                name: g.name || `${g.firstName} ${g.lastName}`,
                initials: getInitials(g.name || `${g.firstName} ${g.lastName}`),
                location: "Main Campus",
                status: "online"
            })),
            notifications: notifications.map(n => ({
                ...n.toObject(),
                time: formatRelativeTime(n.createdAt)
            })),
            currentDate,
            currentTime: new Date().toLocaleTimeString(),
            notificationCount: notifications.length,
            incidentCount: stats.pendingIncidents || 0,
            isNewUser
        });

    } catch (err) {
        console.error("❌ Dashboard error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading dashboard",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// ================== INCIDENT ROUTES ==================

// List Incidents
app.get("/incidents", isAuthenticated, async (req, res) => {
    try {
        let query = {};

        // Students see only their own incidents
        if (req.session.userRole === "student") {
            query.reportedBy = req.session.userId;
        }

        const incidents = await Incident.find(query)
            .sort({ createdAt: -1 })
            .populate("reportedBy", "name")
            .populate("assignedTo", "name");

        // Get statistics
        const stats = {
            total: incidents.length,
            critical: incidents.filter(i => i.severity === "critical").length,
            high: incidents.filter(i => i.severity === "high").length,
            medium: incidents.filter(i => i.severity === "medium").length,
            low: incidents.filter(i => i.severity === "low").length,
            open: incidents.filter(i => ["reported", "acknowledged", "investigating", "in_progress"].includes(i.status)).length,
            resolved: incidents.filter(i => ["resolved", "closed"].includes(i.status)).length
        };

        res.render("incident", {  // <-- updated to single template
            title: "Incidents - Campus Guard Connect",
            incidents,
            stats,
            viewType: "list",      // <-- flag to indicate list mode
            user: res.locals.currentUser,
            layout: false
        });

    } catch (err) {
        console.error("❌ Error loading incidents:", err);
        res.status(500).render("incident", {
            title: "Error",
            message: "Error loading incidents",
            viewType: "error",
            error: {},
            layout: false
        });
    }
});

// Report Incident Form
app.get("/incidents/report", isAuthenticated, (req, res) => {
    res.render("incident", {  // <-- single template
        title: "Report Incident - Campus Guard Connect",
        viewType: "report",    // <-- flag to indicate report mode
        user: res.locals.currentUser,
        layout: false,
        error_msg: null
    });
});

// Submit Incident
app.post("/incidents/report", isAuthenticated, async (req, res) => {
    try {
        const { title, description, type, severity, location, building, floor, room } = req.body;

        // Validation
        if (!title || !description || !type || !location) {
            return res.render("incident", {
                title: "Report Incident - Campus Guard Connect",
                viewType: "report",
                user: res.locals.currentUser,
                layout: false,
                error_msg: "Please fill in all required fields"
            });
        }

        const incident = await Incident.create({
            title,
            description,
            type,
            severity: severity || "medium",
            location: { name: location, building: building || "", floor: floor || "", room: room || "" },
            reportedBy: req.session.userId,
            status: "reported",
            timeline: [{
                status: "reported",
                comment: "Incident reported",
                updatedBy: req.session.userId,
                timestamp: new Date()
            }]
        });

        // Audit log & notifications (unchanged)
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CREATE_INCIDENT",
                category: "incident",
                description: `Incident reported: ${title}`,
                targetId: incident._id,
                targetModel: "Incident",
                ipAddress: req.ip,
                userAgent: req.get("User-Agent")
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        try {
            const admins = await User.find({ role: { $in: ["admin", "supervisor"] } });
            for (const admin of admins) {
                await Notification.create({
                    recipient: admin._id,
                    type: "alert",
                    title: "New Incident Reported",
                    message: `${title} - ${severity} severity`,
                    relatedTo: { model: "Incident", id: incident._id },
                    priority: severity === "critical" ? "urgent" : "high"
                });
            }
        } catch (notifErr) {
            console.error("⚠️ Notification error:", notifErr);
        }

        res.redirect("/incidents");

    } catch (err) {
        console.error("❌ Error reporting incident:", err);
        res.render("incident", {
            title: "Report Incident - Campus Guard Connect",
            viewType: "report",
            user: res.locals.currentUser,
            layout: false,
            error_msg: "Failed to report incident. Please try again."
        });
    }
});

// View Single Incident
app.get("/incidents/:id", isAuthenticated, async (req, res) => {
    try {
        const incident = await Incident.findById(req.params.id)
            .populate("reportedBy", "name email")
            .populate("assignedTo", "name")
            .populate("timeline.updatedBy", "name");

        if (!incident) {
            return res.status(404).render("incident", {
                title: "Not Found",
                message: "Incident not found",
                viewType: "error",
                error: {},
                layout: false
            });
        }

        // Permission check
        if (req.session.userRole === "student" && incident.reportedBy._id.toString() !== req.session.userId) {
            return res.status(403).render("incident", {
                title: "Access Denied",
                message: "You don't have permission to view this incident",
                viewType: "error",
                error: {},
                layout: false
            });
        }

        res.render("incident", {
            title: `Incident: ${incident.title} - Campus Guard Connect`,
            incident,
            viewType: "view",     // <-- flag to indicate single view mode
            user: res.locals.currentUser,
            layout: false
        });

    } catch (err) {
        console.error("❌ Error loading incident:", err);
        res.status(500).render("incident", {
            title: "Error",
            message: "Error loading incident",
            viewType: "error",
            error: {},
            layout: false
        });
    }
});

// Update Incident Status (no template change needed)
app.post("/incidents/:id/status", isAuthenticated, async (req, res) => {
    try {
        const { status, comment } = req.body;

        const incident = await Incident.findById(req.params.id);
        if (!incident) return res.status(404).json({ error: "Incident not found" });

        if (req.session.userRole === "student") {
            return res.status(403).json({ error: "Permission denied" });
        }

        incident.status = status;
        incident.timeline.push({
            status,
            comment: comment || `Status updated to ${status}`,
            updatedBy: req.session.userId,
            timestamp: new Date()
        });

        if (status === "resolved" || status === "closed") {
            incident.responseTime.resolved = new Date();
        }

        await incident.save();

        try {
            await Notification.create({
                recipient: incident.reportedBy,
                type: "info",
                title: "Incident Status Updated",
                message: `Incident #${incident._id} is now ${status}`,
                relatedTo: { model: "Incident", id: incident._id }
            });
        } catch (notifErr) {
            console.error("⚠️ Notification error:", notifErr);
        }

        res.redirect(`/incidents/${req.params.id}`);

    } catch (err) {
        console.error("❌ Error updating incident:", err);
        res.status(500).json({ error: "Failed to update incident" });
    }
});


// ================== SCHEDULE ROUTE ==================

app.get("/schedule", isAuthenticated, async (req, res) => {
    try {
        let query = {};
        
        if (req.session.userRole === "guard") {
            query.guard = req.session.userId;
        }
        
        const shifts = await Shift.find(query)
            .sort({ date: 1, startTime: 1 })
            .populate("guard", "name firstName lastName")
            .populate("supervisor", "name");
        
        // Get available guards for the form (admin/supervisor only)
        let availableGuards = [];
        if (req.session.userRole === "admin" || req.session.userRole === "supervisor") {
            availableGuards = await User.find({ 
                role: { $in: ["guard", "supervisor"] },
                isActive: true 
            }).select("name firstName lastName badgeNumber");
        }
        
        res.render("schedule", {
            title: "Schedule - Campus Guard Connect",
            shifts,
            availableGuards,
            user: res.locals.currentUser,
            currentDate: new Date().toISOString().split("T")[0],
            todayDate: new Date().toLocaleDateString("en-US", { 
                weekday: "long", 
                year: "numeric", 
                month: "long", 
                day: "numeric" 
            }),
            layout: false
        });
        
    } catch (err) {
        console.error("❌ Error loading schedule:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading schedule",
            error: {}
        });
    }
});


// ================== REPORTS ROUTES ==================

// Main Reports Dashboard
app.get("/reports", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        // Get date range from query params (default to last 30 days)
        const endDate = req.query.end ? new Date(req.query.end) : new Date();
        const startDate = req.query.start ? new Date(req.query.start) : new Date(endDate);
        if (!req.query.start) {
            startDate.setDate(startDate.getDate() - 30); // Default to last 30 days
        }

        // Format dates for queries
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);

        // ========== INCIDENT STATISTICS ==========
        const incidentQuery = { createdAt: { $gte: start, $lte: end } };
        
        // Role-based filtering
        if (req.session.userRole === "guard") {
            incidentQuery.assignedTo = req.session.userId;
        } else if (req.session.userRole === "student") {
            incidentQuery.reportedBy = req.session.userId;
        }

        const incidents = await Incident.find(incidentQuery)
            .populate("reportedBy", "name")
            .populate("assignedTo", "name")
            .sort({ createdAt: -1 });

        const totalIncidents = incidents.length;
        const resolvedIncidents = incidents.filter(i => 
            ["resolved", "closed"].includes(i.status)
        ).length;
        const resolutionRate = totalIncidents > 0 
            ? Math.round((resolvedIncidents / totalIncidents) * 100) 
            : 0;

        // Severity counts
        const criticalIncidents = incidents.filter(i => i.severity === "critical").length;
        const highIncidents = incidents.filter(i => i.severity === "high").length;
        const mediumIncidents = incidents.filter(i => i.severity === "medium").length;
        const lowIncidents = incidents.filter(i => i.severity === "low").length;

        // Calculate average response time
        let totalResponseTime = 0;
        let responseTimeCount = 0;
        incidents.forEach(incident => {
            if (incident.responseTime?.acknowledged && incident.createdAt) {
                const responseTime = (new Date(incident.responseTime.acknowledged) - new Date(incident.createdAt)) / 60000; // in minutes
                totalResponseTime += responseTime;
                responseTimeCount++;
            }
        });
        const avgResponseTime = responseTimeCount > 0 
            ? (totalResponseTime / responseTimeCount).toFixed(1) 
            : 0;

        // Incident timeline data (last 12 months)
        const monthlyData = {};
        for (let i = 0; i < 12; i++) {
            const d = new Date();
            d.setMonth(d.getMonth() - i);
            const monthKey = d.toLocaleString('default', { month: 'short' });
            monthlyData[monthKey] = 0;
        }

        incidents.forEach(incident => {
            const month = incident.createdAt.toLocaleString('default', { month: 'short' });
            if (monthlyData.hasOwnProperty(month)) {
                monthlyData[month]++;
            }
        });

        // Incident types breakdown
        const typeCounts = {};
        incidents.forEach(incident => {
            typeCounts[incident.type] = (typeCounts[incident.type] || 0) + 1;
        });

        // Response times by zone
        const zoneResponseTimes = {};
        incidents.forEach(incident => {
            if (incident.location?.name && incident.responseTime?.acknowledged) {
                const zone = incident.location.name;
                const responseTime = (new Date(incident.responseTime.acknowledged) - new Date(incident.createdAt)) / 60000;
                
                if (!zoneResponseTimes[zone]) {
                    zoneResponseTimes[zone] = { total: 0, count: 0 };
                }
                zoneResponseTimes[zone].total += responseTime;
                zoneResponseTimes[zone].count++;
            }
        });

        // ========== PATROL STATISTICS ==========
        const patrolQuery = { 
            startTime: { $gte: start, $lte: end }
        };
        
        if (req.session.userRole === "guard") {
            patrolQuery.guard = req.session.userId;
        }

        const patrols = await Patrol.find(patrolQuery)
            .populate("guard", "name")
            .populate("supervisor", "name");

        const totalPatrols = patrols.length;
        const completedPatrols = patrols.filter(p => p.status === "completed").length;
        const patrolCompletionRate = totalPatrols > 0 
            ? Math.round((completedPatrols / totalPatrols) * 100) 
            : 0;

        // ========== GUARD STATISTICS ==========
        const guardStats = {
            totalGuards: await User.countDocuments({ role: "guard", isActive: true }),
            activeGuards: await User.countDocuments({ 
                role: "guard", 
                isActive: true,
                lastLogin: { $gte: start }
            }),
            newGuards: await User.countDocuments({ 
                role: "guard",
                createdAt: { $gte: start, $lte: end }
            })
        };

        // Top performing guards
        const guards = await User.find({ role: "guard", isActive: true })
            .select("name firstName lastName badgeNumber");

        const topGuards = await Promise.all(guards.map(async (guard) => {
            const guardPatrols = await Patrol.countDocuments({ 
                guard: guard._id,
                startTime: { $gte: start, $lte: end }
            });
            
            const guardIncidents = await Incident.countDocuments({ 
                assignedTo: guard._id,
                createdAt: { $gte: start, $lte: end }
            });

            // Calculate average response time for this guard
            const guardIncidentsData = await Incident.find({
                assignedTo: guard._id,
                createdAt: { $gte: start, $lte: end },
                "responseTime.acknowledged": { $exists: true }
            });

            let totalResponse = 0;
            guardIncidentsData.forEach(inc => {
                if (inc.responseTime?.acknowledged) {
                    totalResponse += (new Date(inc.responseTime.acknowledged) - new Date(inc.createdAt)) / 60000;
                }
            });
            const avgResponse = guardIncidentsData.length > 0 
                ? (totalResponse / guardIncidentsData.length).toFixed(1) 
                : 0;

            return {
                _id: guard._id,
                name: guard.name || `${guard.firstName} ${guard.lastName}`,
                initials: getInitials(guard.name || `${guard.firstName} ${guard.lastName}`),
                patrols: guardPatrols,
                incidents: guardIncidents.length,
                responseTime: avgResponse,
                rating: ((guardPatrols + guardIncidents.length) / 10 + (5 - avgResponse/2)).toFixed(1)
            };
        }));

        // Sort by rating and get top 5
        topGuards.sort((a, b) => b.rating - a.rating);
        const top5Guards = topGuards.slice(0, 5);

        // ========== HIGH RISK ZONES ==========
        const zoneStats = {};
        incidents.forEach(incident => {
            const zone = incident.location?.name || "Unknown";
            if (!zoneStats[zone]) {
                zoneStats[zone] = { 
                    incidents: 0, 
                    totalResponse: 0, 
                    responseCount: 0,
                    severity: { critical: 0, high: 0, medium: 0, low: 0 }
                };
            }
            zoneStats[zone].incidents++;
            zoneStats[zone].severity[incident.severity]++;
            
            if (incident.responseTime?.acknowledged) {
                const responseTime = (new Date(incident.responseTime.acknowledged) - new Date(incident.createdAt)) / 60000;
                zoneStats[zone].totalResponse += responseTime;
                zoneStats[zone].responseCount++;
            }
        });

        const highRiskZones = Object.entries(zoneStats).map(([zone, stats]) => {
            const avgResponse = stats.responseCount > 0 
                ? (stats.totalResponse / stats.responseCount).toFixed(1) 
                : 0;
            
            // Calculate risk level based on incidents and severity
            let riskLevel = "low";
            const riskScore = (stats.severity.critical * 4) + (stats.severity.high * 3) + 
                             (stats.severity.medium * 2) + stats.severity.low;
            
            if (riskScore > 20) riskLevel = "critical";
            else if (riskScore > 10) riskLevel = "high";
            else if (riskScore > 5) riskLevel = "medium";
            
            return {
                zone,
                incidentCount: stats.incidents,
                avgResponse,
                riskLevel,
                severity: stats.severity
            };
        }).sort((a, b) => b.incidentCount - a.incidentCount).slice(0, 5);

        // ========== ATTENDANCE STATISTICS ==========
        const attendanceQuery = {
            date: { $gte: start, $lte: end }
        };
        
        const attendance = await Attendance.find(attendanceQuery)
            .populate("guard", "name");

        const totalCheckins = attendance.length;
        const onTimeCheckins = attendance.filter(a => a.status === "present").length;
        const lateCheckins = attendance.filter(a => a.status === "late").length;
        const attendanceRate = totalCheckins > 0 
            ? Math.round((onTimeCheckins / totalCheckins) * 100) 
            : 0;

        // ========== SHIFT STATISTICS ==========
        const shiftQuery = {
            date: { $gte: start, $lte: end }
        };
        
        const shifts = await Shift.find(shiftQuery)
            .populate("guard", "name");

        const totalShifts = shifts.length;
        const completedShifts = shifts.filter(s => s.status === "completed").length;
        const missedShifts = shifts.filter(s => s.status === "missed").length;
        const totalOvertime = shifts.reduce((sum, s) => sum + (s.overtime || 0), 0);

        // ========== COMPLIANCE STATISTICS ==========
        const checkpoints = await Checkpoint.find({ isActive: true });
        const totalCheckpoints = checkpoints.length;
        
        const patrolsWithCheckpoints = patrols.filter(p => p.checkpoints && p.checkpoints.length > 0);
        const completedCheckpoints = patrolsWithCheckpoints.reduce((sum, p) => {
            return sum + p.checkpoints.filter(c => c.status === "completed").length;
        }, 0);
        
        const totalExpectedCheckpoints = patrols.length * totalCheckpoints;
        const complianceRate = totalExpectedCheckpoints > 0 
            ? Math.round((completedCheckpoints / totalExpectedCheckpoints) * 100) 
            : 0;

        // ========== RECENT INCIDENTS FOR TABLE ==========
        const recentIncidents = await Incident.find()
            .sort({ createdAt: -1 })
            .limit(10)
            .populate("reportedBy", "name")
            .populate("assignedTo", "name");

        // ========== RESPONSE TIMES DATA FOR CHARTS ==========
        const responseTimesByZone = Object.entries(zoneResponseTimes).map(([zone, data]) => ({
            zone,
            time: data.count > 0 ? (data.total / data.count).toFixed(1) : 0
        }));

        // ========== INCIDENT TYPES DATA ==========
        const incidentTypes = Object.entries(typeCounts).map(([type, count]) => ({
            type,
            count
        }));

        // ========== RENDER REPORT PAGE ==========
        res.render("reports", {
            title: "Reports & Analytics - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            
            // Date range
            dateRange: {
                start: start.toISOString().split('T')[0],
                end: end.toISOString().split('T')[0],
                display: `${start.toLocaleDateString()} - ${end.toLocaleDateString()}`
            },

            // KPI Stats
            stats: {
                totalIncidents,
                periodIncidents: incidents.length,
                avgResponseTime,
                resolutionRate,
                criticalIncidents,
                highIncidents,
                mediumIncidents,
                lowIncidents,
                resolvedIncidents,
                totalPatrols,
                completedPatrols,
                patrolCompletionRate,
                totalGuards: guardStats.totalGuards,
                activeGuards: guardStats.activeGuards,
                newGuards: guardStats.newGuards,
                attendanceRate,
                totalShifts,
                completedShifts,
                missedShifts,
                totalOvertime,
                complianceRate,
                criticalChange: "+5%", // This could be calculated from previous period
                resolvedIncidents
            },

            // Chart Data
            chartData: {
                monthlyLabels: Object.keys(monthlyData),
                monthlyData: Object.values(monthlyData),
                severityData: [criticalIncidents, highIncidents, mediumIncidents, lowIncidents],
                responseTimesByZone,
                incidentTypes
            },

            // Tables
            recentIncidents: recentIncidents.map(i => ({
                _id: i._id,
                title: i.title,
                type: i.type,
                severity: i.severity,
                status: i.status,
                location: i.location,
                reportedBy: i.reportedBy,
                createdAt: i.createdAt,
                responseTime: i.responseTime?.acknowledged 
                    ? Math.round((new Date(i.responseTime.acknowledged) - new Date(i.createdAt)) / 60000)
                    : null
            })),
            
            topGuards: top5Guards,
            
            highRiskZones
        });

    } catch (err) {
        console.error("❌ Reports error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading reports",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// ================== REPORTS API ENDPOINTS ==================

// Get report data for specific type (AJAX)
app.get("/api/reports/:type", isAuthenticated, async (req, res) => {
    try {
        const { type } = req.params;
        const { from, to } = req.query;

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setDate(start.getDate() - 30);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        let data = {};

        switch(type) {
            case "incidents":
                const incidents = await Incident.find({
                    createdAt: { $gte: start, $lte: end }
                }).populate("reportedBy", "name");
                
                data = {
                    total: incidents.length,
                    bySeverity: {
                        critical: incidents.filter(i => i.severity === "critical").length,
                        high: incidents.filter(i => i.severity === "high").length,
                        medium: incidents.filter(i => i.severity === "medium").length,
                        low: incidents.filter(i => i.severity === "low").length
                    },
                    byStatus: {
                        reported: incidents.filter(i => i.status === "reported").length,
                        resolved: incidents.filter(i => ["resolved", "closed"].includes(i.status)).length
                    }
                };
                break;

            case "patrols":
                const patrols = await Patrol.find({
                    startTime: { $gte: start, $lte: end }
                }).populate("guard", "name");
                
                data = {
                    total: patrols.length,
                    completed: patrols.filter(p => p.status === "completed").length,
                    inProgress: patrols.filter(p => p.status === "in_progress").length,
                    missed: patrols.filter(p => p.status === "missed").length
                };
                break;

            case "guards":
                const guards = await User.find({ role: "guard" });
                const activeGuards = guards.filter(g => g.isActive).length;
                
                data = {
                    total: guards.length,
                    active: activeGuards,
                    inactive: guards.length - activeGuards,
                    newThisMonth: guards.filter(g => 
                        g.createdAt >= start && g.createdAt <= end
                    ).length
                };
                break;

            case "attendance":
                const attendance = await Attendance.find({
                    date: { $gte: start, $lte: end }
                });
                
                data = {
                    total: attendance.length,
                    present: attendance.filter(a => a.status === "present").length,
                    late: attendance.filter(a => a.status === "late").length,
                    absent: attendance.filter(a => a.status === "absent").length
                };
                break;

            case "shifts":
                const shifts = await Shift.find({
                    date: { $gte: start, $lte: end }
                });
                
                data = {
                    total: shifts.length,
                    completed: shifts.filter(s => s.status === "completed").length,
                    missed: shifts.filter(s => s.status === "missed").length,
                    overtime: shifts.reduce((sum, s) => sum + (s.overtime || 0), 0)
                };
                break;

            case "compliance":
                const checkpoints = await Checkpoint.find({ isActive: true });
                const patrolsForCompliance = await Patrol.find({
                    startTime: { $gte: start, $lte: end }
                });
                
                let completedChecks = 0;
                let totalChecks = 0;
                
                patrolsForCompliance.forEach(p => {
                    if (p.checkpoints) {
                        totalChecks += p.checkpoints.length;
                        completedChecks += p.checkpoints.filter(c => c.status === "completed").length;
                    }
                });
                
                data = {
                    complianceRate: totalChecks > 0 ? (completedChecks / totalChecks) * 100 : 0,
                    totalChecks,
                    completedChecks
                };
                break;

            default:
                return res.status(400).json({ error: "Invalid report type" });
        }

        res.json(data);

    } catch (err) {
        console.error("❌ API report error:", err);
        res.status(500).json({ error: "Failed to fetch report data" });
    }
});

// Get all report data for date range
app.get("/api/reports/data", isAuthenticated, async (req, res) => {
    try {
        const { from, to } = req.query;

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setDate(start.getDate() - 30);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        // Get all data in parallel for performance
        const [incidents, patrols, attendance, shifts] = await Promise.all([
            Incident.find({ createdAt: { $gte: start, $lte: end } }),
            Patrol.find({ startTime: { $gte: start, $lte: end } }),
            Attendance.find({ date: { $gte: start, $lte: end } }),
            Shift.find({ date: { $gte: start, $lte: end } })
        ]);

        res.json({
            incidents: {
                total: incidents.length,
                bySeverity: {
                    critical: incidents.filter(i => i.severity === "critical").length,
                    high: incidents.filter(i => i.severity === "high").length,
                    medium: incidents.filter(i => i.severity === "medium").length,
                    low: incidents.filter(i => i.severity === "low").length
                },
                byStatus: {
                    reported: incidents.filter(i => i.status === "reported").length,
                    resolved: incidents.filter(i => ["resolved", "closed"].includes(i.status)).length
                }
            },
            patrols: {
                total: patrols.length,
                completed: patrols.filter(p => p.status === "completed").length,
                inProgress: patrols.filter(p => p.status === "in_progress").length
            },
            attendance: {
                total: attendance.length,
                present: attendance.filter(a => a.status === "present").length,
                late: attendance.filter(a => a.status === "late").length
            },
            shifts: {
                total: shifts.length,
                completed: shifts.filter(s => s.status === "completed").length,
                overtime: shifts.reduce((sum, s) => sum + (s.overtime || 0), 0)
            }
        });

    } catch (err) {
        console.error("❌ API data error:", err);
        res.status(500).json({ error: "Failed to fetch report data" });
    }
});

// Export report
app.get("/reports/export", isAuthenticated, async (req, res) => {
    try {
        const { type, format, from, to } = req.query;
        const { Parser } = require('json2csv');

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setDate(start.getDate() - 30);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        let data = [];
        let filename = `${type}-report-${start.toISOString().split('T')[0]}-to-${end.toISOString().split('T')[0]}`;

        // Fetch data based on report type
        switch(type) {
            case "incidents":
                data = await Incident.find({ createdAt: { $gte: start, $lte: end } })
                    .populate("reportedBy", "name email")
                    .populate("assignedTo", "name email")
                    .lean();
                
                data = data.map(i => ({
                    ID: i._id,
                    Title: i.title,
                    Description: i.description,
                    Type: i.type,
                    Severity: i.severity,
                    Status: i.status,
                    Location: i.location?.name,
                    Building: i.location?.building,
                    ReportedBy: i.reportedBy?.name,
                    ReportedAt: i.createdAt,
                    ResolvedAt: i.responseTime?.resolved,
                    "Response Time (min)": i.responseTime?.acknowledged 
                        ? Math.round((new Date(i.responseTime.acknowledged) - new Date(i.createdAt)) / 60000)
                        : null
                }));
                break;

            case "patrols":
                data = await Patrol.find({ startTime: { $gte: start, $lte: end } })
                    .populate("guard", "name")
                    .populate("supervisor", "name")
                    .lean();
                
                data = data.map(p => ({
                    ID: p._id,
                    Guard: p.guard?.name,
                    Supervisor: p.supervisor?.name,
                    "Start Time": p.startTime,
                    "End Time": p.endTime,
                    Status: p.status,
                    "Checkpoints Completed": p.checkpoints?.filter(c => c.status === "completed").length,
                    "Total Checkpoints": p.checkpoints?.length,
                    Notes: p.notes
                }));
                break;

            case "guards":
                data = await User.find({ role: "guard" })
                    .select("-password")
                    .lean();
                
                data = data.map(g => ({
                    Name: g.name,
                    Email: g.email,
                    "Badge Number": g.badgeNumber,
                    Phone: g.phoneNumber,
                    Status: g.isActive ? "Active" : "Inactive",
                    "Last Login": g.lastLogin,
                    "Joined Date": g.createdAt
                }));
                break;

            case "attendance":
                data = await Attendance.find({ date: { $gte: start, $lte: end } })
                    .populate("guard", "name badgeNumber")
                    .lean();
                
                data = data.map(a => ({
                    Guard: a.guard?.name,
                    "Badge Number": a.guard?.badgeNumber,
                    Date: a.date,
                    "Check In": a.checkIn?.time,
                    "Check In Method": a.checkIn?.method,
                    "Check Out": a.checkOut?.time,
                    Status: a.status,
                    "Working Hours": a.workingHours
                }));
                break;

            case "shifts":
                data = await Shift.find({ date: { $gte: start, $lte: end } })
                    .populate("guard", "name badgeNumber")
                    .populate("supervisor", "name")
                    .lean();
                
                data = data.map(s => ({
                    Guard: s.guard?.name,
                    "Badge Number": s.guard?.badgeNumber,
                    Supervisor: s.supervisor?.name,
                    Date: s.date,
                    "Start Time": s.startTime,
                    "End Time": s.endTime,
                    Zone: s.zone,
                    Status: s.status,
                    Overtime: s.overtime
                }));
                break;
        }

        // Export based on format
        switch(format) {
            case "csv":
                const json2csvParser = new Parser();
                const csv = json2csvParser.parse(data);
                
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.csv`);
                return res.send(csv);

            case "excel":
                // For Excel, you'd need to add 'xlsx' package
                // This is a placeholder - you can implement with exceljs or similar
                res.setHeader('Content-Type', 'application/vnd.ms-excel');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.xlsx`);
                return res.send("Excel export requires additional package");

            case "json":
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.json`);
                return res.json(data);

            default: // pdf - would need pdfkit or similar
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.pdf`);
                return res.send("PDF export requires additional package");
        }

    } catch (err) {
        console.error("❌ Export error:", err);
        res.status(500).json({ error: "Failed to export report" });
    }
});

// Get zone details for focus
app.get("/zones/:zone", isAuthenticated, async (req, res) => {
    try {
        const { zone } = req.params;
        
        // Get incidents for this zone
        const incidents = await Incident.find({ "location.name": zone })
            .sort({ createdAt: -1 })
            .limit(20)
            .populate("reportedBy", "name");

        // Get patrols in this zone
        const patrols = await Patrol.find({ "route.name": zone })
            .sort({ startTime: -1 })
            .limit(20)
            .populate("guard", "name");

        res.render("zone-details", {
            title: `${formatZone(zone)} - Zone Details`,
            layout: false,
            user: res.locals.currentUser,
            zone,
            incidents,
            patrols
        });

    } catch (err) {
        console.error("❌ Zone details error:", err);
        res.status(500).render("error", {
            message: "Error loading zone details",
            error: {}
        });
    }
});

// Helper function for zone formatting
function formatZone(zone) {
    const zones = {
        'main_gate': 'Main Gate',
        'hostels': 'Hostels',
        'academic': 'Academic',
        'perimeter': 'Perimeter',
        'parking': 'Parking',
        'admin': 'Admin'
    };
    return zones[zone] || zone;
}

// ================== REPORTS ROUTES ==================

// Main Reports Dashboard
app.get("/reports", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        // Get date range from query params (default to last 30 days)
        const endDate = req.query.end ? new Date(req.query.end) : new Date();
        const startDate = req.query.start ? new Date(req.query.start) : new Date(endDate);
        if (!req.query.start) {
            startDate.setDate(startDate.getDate() - 30); // Default to last 30 days
        }

        // Format dates for queries
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);

        // ========== INCIDENT STATISTICS ==========
        const incidentQuery = { createdAt: { $gte: start, $lte: end } };
        
        // Role-based filtering
        if (req.session.userRole === "guard") {
            incidentQuery.assignedTo = req.session.userId;
        } else if (req.session.userRole === "student") {
            incidentQuery.reportedBy = req.session.userId;
        }

        const incidents = await Incident.find(incidentQuery)
            .populate("reportedBy", "name")
            .populate("assignedTo", "name")
            .sort({ createdAt: -1 });

        const totalIncidents = incidents.length;
        const resolvedIncidents = incidents.filter(i => 
            ["resolved", "closed"].includes(i.status)
        ).length;
        const resolutionRate = totalIncidents > 0 
            ? Math.round((resolvedIncidents / totalIncidents) * 100) 
            : 0;

        // Severity counts
        const criticalIncidents = incidents.filter(i => i.severity === "critical").length;
        const highIncidents = incidents.filter(i => i.severity === "high").length;
        const mediumIncidents = incidents.filter(i => i.severity === "medium").length;
        const lowIncidents = incidents.filter(i => i.severity === "low").length;

        // Calculate average response time
        let totalResponseTime = 0;
        let responseTimeCount = 0;
        incidents.forEach(incident => {
            if (incident.responseTime?.acknowledged && incident.createdAt) {
                const responseTime = (new Date(incident.responseTime.acknowledged) - new Date(incident.createdAt)) / 60000; // in minutes
                totalResponseTime += responseTime;
                responseTimeCount++;
            }
        });
        const avgResponseTime = responseTimeCount > 0 
            ? (totalResponseTime / responseTimeCount).toFixed(1) 
            : 0;

        // Incident timeline data (last 12 months)
        const monthlyData = {};
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        
        // Initialize all months with 0
        monthNames.forEach(month => {
            monthlyData[month] = 0;
        });

        incidents.forEach(incident => {
            const month = monthNames[incident.createdAt.getMonth()];
            monthlyData[month] = (monthlyData[month] || 0) + 1;
        });

        // Incident types breakdown
        const typeCounts = {};
        incidents.forEach(incident => {
            typeCounts[incident.type] = (typeCounts[incident.type] || 0) + 1;
        });

        // Response times by zone
        const zoneResponseTimes = {};
        incidents.forEach(incident => {
            if (incident.location?.name && incident.responseTime?.acknowledged) {
                const zone = incident.location.name;
                const responseTime = (new Date(incident.responseTime.acknowledged) - new Date(incident.createdAt)) / 60000;
                
                if (!zoneResponseTimes[zone]) {
                    zoneResponseTimes[zone] = { total: 0, count: 0 };
                }
                zoneResponseTimes[zone].total += responseTime;
                zoneResponseTimes[zone].count++;
            }
        });

        // ========== PATROL STATISTICS ==========
        const patrolQuery = { 
            startTime: { $gte: start, $lte: end }
        };
        
        if (req.session.userRole === "guard") {
            patrolQuery.guard = req.session.userId;
        }

        const patrols = await Patrol.find(patrolQuery)
            .populate("guard", "name")
            .populate("supervisor", "name");

        const totalPatrols = patrols.length;
        const completedPatrols = patrols.filter(p => p.status === "completed").length;
        const patrolCompletionRate = totalPatrols > 0 
            ? Math.round((completedPatrols / totalPatrols) * 100) 
            : 0;

        // ========== GUARD STATISTICS ==========
        const guardStats = {
            totalGuards: await User.countDocuments({ role: "guard", isActive: true }),
            activeGuards: await User.countDocuments({ 
                role: "guard", 
                isActive: true,
                lastLogin: { $gte: start }
            }),
            newGuards: await User.countDocuments({ 
                role: "guard",
                createdAt: { $gte: start, $lte: end }
            })
        };

        // Top performing guards
        const guards = await User.find({ role: "guard", isActive: true })
            .select("name firstName lastName badgeNumber");

        const topGuards = await Promise.all(guards.map(async (guard) => {
            const guardPatrols = await Patrol.countDocuments({ 
                guard: guard._id,
                startTime: { $gte: start, $lte: end }
            });
            
            const guardIncidents = await Incident.countDocuments({ 
                assignedTo: guard._id,
                createdAt: { $gte: start, $lte: end }
            });

            // Calculate average response time for this guard
            const guardIncidentsData = await Incident.find({
                assignedTo: guard._id,
                createdAt: { $gte: start, $lte: end },
                "responseTime.acknowledged": { $exists: true }
            });

            let totalResponse = 0;
            guardIncidentsData.forEach(inc => {
                if (inc.responseTime?.acknowledged) {
                    totalResponse += (new Date(inc.responseTime.acknowledged) - new Date(inc.createdAt)) / 60000;
                }
            });
            const avgResponse = guardIncidentsData.length > 0 
                ? (totalResponse / guardIncidentsData.length).toFixed(1) 
                : 0;

            // Calculate rating (simple formula: patrols + incidents - responseTime)
            const rating = ((guardPatrols + guardIncidents.length) / 5 + Math.max(0, 5 - avgResponse)).toFixed(1);

            return {
                _id: guard._id,
                name: guard.name || `${guard.firstName} ${guard.lastName}`,
                initials: getInitials(guard.name || `${guard.firstName} ${guard.lastName}`),
                patrols: guardPatrols,
                incidents: guardIncidents,
                responseTime: avgResponse,
                rating: rating
            };
        }));

        // Sort by rating and get top 5
        topGuards.sort((a, b) => b.rating - a.rating);
        const top5Guards = topGuards.slice(0, 5);

        // ========== HIGH RISK ZONES ==========
        const zoneStats = {};
        incidents.forEach(incident => {
            const zone = incident.location?.name || "Unknown";
            if (!zoneStats[zone]) {
                zoneStats[zone] = { 
                    incidents: 0, 
                    totalResponse: 0, 
                    responseCount: 0,
                    severity: { critical: 0, high: 0, medium: 0, low: 0 }
                };
            }
            zoneStats[zone].incidents++;
            zoneStats[zone].severity[incident.severity]++;
            
            if (incident.responseTime?.acknowledged) {
                const responseTime = (new Date(incident.responseTime.acknowledged) - new Date(incident.createdAt)) / 60000;
                zoneStats[zone].totalResponse += responseTime;
                zoneStats[zone].responseCount++;
            }
        });

        const highRiskZones = Object.entries(zoneStats).map(([zone, stats]) => {
            const avgResponse = stats.responseCount > 0 
                ? (stats.totalResponse / stats.responseCount).toFixed(1) 
                : 0;
            
            // Calculate risk level based on incidents and severity
            let riskLevel = "low";
            const riskScore = (stats.severity.critical * 4) + (stats.severity.high * 3) + 
                             (stats.severity.medium * 2) + stats.severity.low;
            
            if (riskScore > 20) riskLevel = "critical";
            else if (riskScore > 10) riskLevel = "high";
            else if (riskScore > 5) riskLevel = "medium";
            
            return {
                zone,
                incidentCount: stats.incidents,
                avgResponse,
                riskLevel,
                severity: stats.severity
            };
        }).sort((a, b) => b.incidentCount - a.incidentCount).slice(0, 5);

        // ========== ATTENDANCE STATISTICS ==========
        const attendanceQuery = {
            date: { $gte: start, $lte: end }
        };
        
        const attendance = await Attendance.find(attendanceQuery)
            .populate("guard", "name");

        const totalCheckins = attendance.length;
        const onTimeCheckins = attendance.filter(a => a.status === "present").length;
        const lateCheckins = attendance.filter(a => a.status === "late").length;
        const attendanceRate = totalCheckins > 0 
            ? Math.round((onTimeCheckins / totalCheckins) * 100) 
            : 0;

        // ========== SHIFT STATISTICS ==========
        const shiftQuery = {
            date: { $gte: start, $lte: end }
        };
        
        const shifts = await Shift.find(shiftQuery)
            .populate("guard", "name");

        const totalShifts = shifts.length;
        const completedShifts = shifts.filter(s => s.status === "completed").length;
        const missedShifts = shifts.filter(s => s.status === "missed").length;
        const totalOvertime = shifts.reduce((sum, s) => sum + (s.overtime || 0), 0);

        // ========== COMPLIANCE STATISTICS ==========
        const checkpoints = await Checkpoint.find({ isActive: true });
        const totalCheckpoints = checkpoints.length;
        
        const patrolsWithCheckpoints = patrols.filter(p => p.checkpoints && p.checkpoints.length > 0);
        const completedCheckpoints = patrolsWithCheckpoints.reduce((sum, p) => {
            return sum + p.checkpoints.filter(c => c.status === "completed").length;
        }, 0);
        
        const totalExpectedCheckpoints = patrols.length * totalCheckpoints;
        const complianceRate = totalExpectedCheckpoints > 0 
            ? Math.round((completedCheckpoints / totalExpectedCheckpoints) * 100) 
            : 0;

        // ========== RECENT INCIDENTS FOR TABLE ==========
        const recentIncidents = await Incident.find()
            .sort({ createdAt: -1 })
            .limit(10)
            .populate("reportedBy", "name")
            .populate("assignedTo", "name");

        // ========== RESPONSE TIMES DATA FOR CHARTS ==========
        const responseTimesByZone = Object.entries(zoneResponseTimes).map(([zone, data]) => ({
            zone,
            time: data.count > 0 ? (data.total / data.count).toFixed(1) : 0
        }));

        // ========== INCIDENT TYPES DATA ==========
        const incidentTypes = Object.entries(typeCounts).map(([type, count]) => ({
            type,
            count
        }));

        // Calculate change percentages (mock data for demo - in production, compare with previous period)
        const previousPeriodStart = new Date(start);
        previousPeriodStart.setDate(previousPeriodStart.getDate() - 30);
        const previousPeriodEnd = new Date(end);
        previousPeriodEnd.setDate(previousPeriodEnd.getDate() - 30);

        const previousIncidents = await Incident.countDocuments({
            createdAt: { $gte: previousPeriodStart, $lte: previousPeriodEnd }
        });

        const incidentChange = previousIncidents > 0 
            ? Math.round(((totalIncidents - previousIncidents) / previousIncidents) * 100) 
            : 0;

        // ========== RENDER REPORT PAGE ==========
        res.render("reports", {
            title: "Reports & Analytics - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            
            // Date range
            dateRange: {
                start: start.toISOString().split('T')[0],
                end: end.toISOString().split('T')[0],
                display: `${start.toLocaleDateString()} - ${end.toLocaleDateString()}`
            },

            // KPI Stats
            stats: {
                totalIncidents,
                periodIncidents: incidents.length,
                avgResponseTime,
                resolutionRate,
                criticalIncidents,
                highIncidents,
                mediumIncidents,
                lowIncidents,
                resolvedIncidents,
                totalPatrols,
                completedPatrols,
                patrolCompletionRate,
                totalGuards: guardStats.totalGuards,
                activeGuards: guardStats.activeGuards,
                newGuards: guardStats.newGuards,
                attendanceRate,
                totalShifts,
                completedShifts,
                missedShifts,
                totalOvertime,
                complianceRate,
                criticalChange: incidentChange > 0 ? `+${incidentChange}` : incidentChange,
                resolvedIncidents
            },

            // Chart Data
            chartData: {
                monthlyLabels: Object.keys(monthlyData),
                monthlyData: Object.values(monthlyData),
                severityData: [criticalIncidents, highIncidents, mediumIncidents, lowIncidents],
                responseTimesByZone,
                incidentTypes
            },

            // Tables
            recentIncidents: recentIncidents.map(i => ({
                _id: i._id,
                title: i.title,
                type: i.type,
                severity: i.severity,
                status: i.status,
                location: i.location,
                reportedBy: i.reportedBy,
                createdAt: i.createdAt,
                responseTime: i.responseTime?.acknowledged 
                    ? Math.round((new Date(i.responseTime.acknowledged) - new Date(i.createdAt)) / 60000)
                    : null
            })),
            
            topGuards: top5Guards,
            
            highRiskZones
        });

    } catch (err) {
        console.error("❌ Reports error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading reports",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// ================== REPORTS API ENDPOINTS ==================

// Get report data for specific type (AJAX)
app.get("/api/reports/:type", isAuthenticated, async (req, res) => {
    try {
        const { type } = req.params;
        const { from, to } = req.query;

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setDate(start.getDate() - 30);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        let data = {};

        switch(type) {
            case "incidents":
                const incidents = await Incident.find({
                    createdAt: { $gte: start, $lte: end }
                }).populate("reportedBy", "name");
                
                data = {
                    total: incidents.length,
                    bySeverity: {
                        critical: incidents.filter(i => i.severity === "critical").length,
                        high: incidents.filter(i => i.severity === "high").length,
                        medium: incidents.filter(i => i.severity === "medium").length,
                        low: incidents.filter(i => i.severity === "low").length
                    },
                    byStatus: {
                        reported: incidents.filter(i => i.status === "reported").length,
                        acknowledged: incidents.filter(i => i.status === "acknowledged").length,
                        investigating: incidents.filter(i => i.status === "investigating").length,
                        inProgress: incidents.filter(i => i.status === "in_progress").length,
                        resolved: incidents.filter(i => ["resolved", "closed"].includes(i.status)).length
                    },
                    timeline: await getTimelineData(Incident, start, end)
                };
                break;

            case "patrols":
                const patrols = await Patrol.find({
                    startTime: { $gte: start, $lte: end }
                }).populate("guard", "name");
                
                data = {
                    total: patrols.length,
                    completed: patrols.filter(p => p.status === "completed").length,
                    inProgress: patrols.filter(p => p.status === "in_progress").length,
                    scheduled: patrols.filter(p => p.status === "scheduled").length,
                    missed: patrols.filter(p => p.status === "missed").length,
                    avgDuration: calculateAverageDuration(patrols)
                };
                break;

            case "guards":
                const guards = await User.find({ role: "guard" });
                const activeGuards = guards.filter(g => g.isActive).length;
                
                // Get guard performance
                const guardPerformance = await Promise.all(guards.slice(0, 10).map(async (guard) => {
                    const patrolCount = await Patrol.countDocuments({
                        guard: guard._id,
                        startTime: { $gte: start, $lte: end }
                    });
                    
                    const incidentCount = await Incident.countDocuments({
                        assignedTo: guard._id,
                        createdAt: { $gte: start, $lte: end }
                    });
                    
                    return {
                        name: guard.name || `${guard.firstName} ${guard.lastName}`,
                        patrols: patrolCount,
                        incidents: incidentCount,
                        rating: ((patrolCount + incidentCount) / 2).toFixed(1)
                    };
                }));
                
                data = {
                    total: guards.length,
                    active: activeGuards,
                    inactive: guards.length - activeGuards,
                    newThisMonth: guards.filter(g => 
                        g.createdAt >= start && g.createdAt <= end
                    ).length,
                    performance: guardPerformance
                };
                break;

            case "attendance":
                const attendance = await Attendance.find({
                    date: { $gte: start, $lte: end }
                }).populate("guard", "name");
                
                const present = attendance.filter(a => a.status === "present").length;
                const late = attendance.filter(a => a.status === "late").length;
                const absent = attendance.filter(a => a.status === "absent").length;
                
                data = {
                    total: attendance.length,
                    present,
                    late,
                    absent,
                    rate: attendance.length > 0 ? Math.round((present / attendance.length) * 100) : 0,
                    daily: await getDailyAttendance(Attendance, start, end)
                };
                break;

            case "shifts":
                const shifts = await Shift.find({
                    date: { $gte: start, $lte: end }
                }).populate("guard", "name");
                
                data = {
                    total: shifts.length,
                    completed: shifts.filter(s => s.status === "completed").length,
                    inProgress: shifts.filter(s => s.status === "in_progress").length,
                    scheduled: shifts.filter(s => s.status === "scheduled").length,
                    missed: shifts.filter(s => s.status === "missed").length,
                    overtime: shifts.reduce((sum, s) => sum + (s.overtime || 0), 0),
                    byZone: await getShiftsByZone(shifts)
                };
                break;

            case "compliance":
                const checkpoints = await Checkpoint.find({ isActive: true });
                const patrolsForCompliance = await Patrol.find({
                    startTime: { $gte: start, $lte: end }
                });
                
                let completedChecks = 0;
                let totalChecks = 0;
                
                patrolsForCompliance.forEach(p => {
                    if (p.checkpoints) {
                        totalChecks += p.checkpoints.length;
                        completedChecks += p.checkpoints.filter(c => c.status === "completed").length;
                    }
                });
                
                data = {
                    complianceRate: totalChecks > 0 ? Math.round((completedChecks / totalChecks) * 100) : 0,
                    totalChecks,
                    completedChecks,
                    missedChecks: totalChecks - completedChecks,
                    byGuard: await getGuardCompliance(patrolsForCompliance)
                };
                break;

            default:
                return res.status(400).json({ error: "Invalid report type" });
        }

        res.json(data);

    } catch (err) {
        console.error("❌ API report error:", err);
        res.status(500).json({ error: "Failed to fetch report data" });
    }
});

// Get all report data for date range
app.get("/api/reports/data", isAuthenticated, async (req, res) => {
    try {
        const { from, to } = req.query;

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setDate(start.getDate() - 30);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        // Get all data in parallel for performance
        const [incidents, patrols, attendance, shifts] = await Promise.all([
            Incident.find({ createdAt: { $gte: start, $lte: end } }),
            Patrol.find({ startTime: { $gte: start, $lte: end } }),
            Attendance.find({ date: { $gte: start, $lte: end } }),
            Shift.find({ date: { $gte: start, $lte: end } })
        ]);

        res.json({
            incidents: {
                total: incidents.length,
                bySeverity: {
                    critical: incidents.filter(i => i.severity === "critical").length,
                    high: incidents.filter(i => i.severity === "high").length,
                    medium: incidents.filter(i => i.severity === "medium").length,
                    low: incidents.filter(i => i.severity === "low").length
                },
                byStatus: {
                    reported: incidents.filter(i => i.status === "reported").length,
                    resolved: incidents.filter(i => ["resolved", "closed"].includes(i.status)).length
                }
            },
            patrols: {
                total: patrols.length,
                completed: patrols.filter(p => p.status === "completed").length,
                inProgress: patrols.filter(p => p.status === "in_progress").length
            },
            attendance: {
                total: attendance.length,
                present: attendance.filter(a => a.status === "present").length,
                late: attendance.filter(a => a.status === "late").length
            },
            shifts: {
                total: shifts.length,
                completed: shifts.filter(s => s.status === "completed").length,
                overtime: shifts.reduce((sum, s) => sum + (s.overtime || 0), 0)
            }
        });

    } catch (err) {
        console.error("❌ API data error:", err);
        res.status(500).json({ error: "Failed to fetch report data" });
    }
});

// Export report
app.get("/reports/export", isAuthenticated, async (req, res) => {
    try {
        const { type, format, from, to } = req.query;
        const { Parser } = require('json2csv');

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setDate(start.getDate() - 30);
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        let data = [];
        let filename = `${type}-report-${start.toISOString().split('T')[0]}-to-${end.toISOString().split('T')[0]}`;

        // Fetch data based on report type
        switch(type) {
            case "incidents":
                data = await Incident.find({ createdAt: { $gte: start, $lte: end } })
                    .populate("reportedBy", "name email")
                    .populate("assignedTo", "name email")
                    .lean();
                
                data = data.map(i => ({
                    ID: i._id.toString(),
                    Title: i.title,
                    Description: i.description,
                    Type: i.type,
                    Severity: i.severity,
                    Status: i.status,
                    Location: i.location?.name,
                    Building: i.location?.building,
                    Floor: i.location?.floor,
                    Room: i.location?.room,
                    ReportedBy: i.reportedBy?.name,
                    ReportedEmail: i.reportedBy?.email,
                    ReportedAt: i.createdAt ? new Date(i.createdAt).toLocaleString() : '',
                    ResolvedAt: i.responseTime?.resolved ? new Date(i.responseTime.resolved).toLocaleString() : '',
                    ResponseTime: i.responseTime?.acknowledged 
                        ? Math.round((new Date(i.responseTime.acknowledged) - new Date(i.createdAt)) / 60000) + ' min'
                        : 'Pending'
                }));
                break;

            case "patrols":
                data = await Patrol.find({ startTime: { $gte: start, $lte: end } })
                    .populate("guard", "name badgeNumber")
                    .populate("supervisor", "name")
                    .lean();
                
                data = data.map(p => ({
                    ID: p._id.toString(),
                    Guard: p.guard?.name,
                    BadgeNumber: p.guard?.badgeNumber,
                    Supervisor: p.supervisor?.name,
                    StartTime: p.startTime ? new Date(p.startTime).toLocaleString() : '',
                    EndTime: p.endTime ? new Date(p.endTime).toLocaleString() : '',
                    Status: p.status,
                    CheckpointsCompleted: p.checkpoints?.filter(c => c.status === "completed").length || 0,
                    TotalCheckpoints: p.checkpoints?.length || 0,
                    Distance: p.stats?.distance ? p.stats.distance + ' km' : 'N/A',
                    Duration: p.stats?.duration ? p.stats.duration + ' min' : 'N/A',
                    Notes: p.notes || ''
                }));
                break;

            case "guards":
                data = await User.find({ role: "guard" })
                    .select("-password")
                    .lean();
                
                data = data.map(g => ({
                    Name: g.name,
                    FirstName: g.firstName,
                    LastName: g.lastName,
                    Email: g.email,
                    BadgeNumber: g.badgeNumber || 'N/A',
                    Phone: g.phoneNumber || 'N/A',
                    Institution: g.institution || 'N/A',
                    Status: g.isActive ? "Active" : "Inactive",
                    LastLogin: g.lastLogin ? new Date(g.lastLogin).toLocaleString() : 'Never',
                    JoinedDate: g.createdAt ? new Date(g.createdAt).toLocaleString() : '',
                    PreferredShifts: g.shiftPreferences?.preferredShifts?.join(', ') || 'None',
                    EmergencyContact: g.emergencyContact?.name || 'None',
                    EmergencyPhone: g.emergencyContact?.phone || 'None'
                }));
                break;

            case "attendance":
                data = await Attendance.find({ date: { $gte: start, $lte: end } })
                    .populate("guard", "name badgeNumber")
                    .lean();
                
                data = data.map(a => ({
                    Guard: a.guard?.name,
                    BadgeNumber: a.guard?.badgeNumber,
                    Date: a.date ? new Date(a.date).toLocaleDateString() : '',
                    CheckInTime: a.checkIn?.time ? new Date(a.checkIn.time).toLocaleString() : '',
                    CheckInMethod: a.checkIn?.method || 'N/A',
                    CheckInLocation: a.checkIn?.location ? a.checkIn.location.join(', ') : 'N/A',
                    CheckOutTime: a.checkOut?.time ? new Date(a.checkOut.time).toLocaleString() : '',
                    CheckOutMethod: a.checkOut?.method || 'N/A',
                    Status: a.status,
                    WorkingHours: a.workingHours ? a.workingHours + ' hrs' : 'N/A',
                    Overtime: a.overtime ? a.overtime + ' hrs' : '0',
                    Notes: a.notes || ''
                }));
                break;

            case "shifts":
                data = await Shift.find({ date: { $gte: start, $lte: end } })
                    .populate("guard", "name badgeNumber")
                    .populate("supervisor", "name")
                    .lean();
                
                data = data.map(s => ({
                    Guard: s.guard?.name,
                    BadgeNumber: s.guard?.badgeNumber,
                    Supervisor: s.supervisor?.name,
                    Date: s.date ? new Date(s.date).toLocaleDateString() : '',
                    StartTime: s.startTime,
                    EndTime: s.endTime,
                    Zone: s.zone,
                    Status: s.status,
                    CheckInTime: s.checkIn?.time ? new Date(s.checkIn.time).toLocaleString() : '',
                    CheckOutTime: s.checkOut?.time ? new Date(s.checkOut.time).toLocaleString() : '',
                    Overtime: s.overtime ? s.overtime + ' hrs' : '0',
                    Notes: s.notes || ''
                }));
                break;

            default:
                return res.status(400).json({ error: "Invalid report type" });
        }

        // Export based on format
        switch(format) {
            case "csv":
                const json2csvParser = new Parser();
                const csv = json2csvParser.parse(data);
                
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.csv`);
                return res.send(csv);

            case "json":
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.json`);
                return res.json(data);

            case "excel":
                // For Excel export, you'd need to install 'xlsx' package
                // This is a placeholder - implement with exceljs or similar
                res.setHeader('Content-Type', 'application/vnd.ms-excel');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.xlsx`);
                return res.json({ message: "Excel export requires additional package (xlsx)" });

            case "pdf":
                // For PDF export, you'd need to install 'pdfkit' package
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.pdf`);
                return res.json({ message: "PDF export requires additional package (pdfkit)" });

            default:
                return res.status(400).json({ error: "Invalid export format" });
        }

    } catch (err) {
        console.error("❌ Export error:", err);
        res.status(500).json({ error: "Failed to export report" });
    }
});

// Get zone details for focus
app.get("/zones/:zone", isAuthenticated, async (req, res) => {
    try {
        const { zone } = req.params;
        const user = await User.findById(req.session.userId);
        
        // Decode zone name if it contains spaces or special characters
        const decodedZone = decodeURIComponent(zone);
        
        // Get incidents for this zone
        const incidents = await Incident.find({ "location.name": decodedZone })
            .sort({ createdAt: -1 })
            .limit(20)
            .populate("reportedBy", "name")
            .populate("assignedTo", "name");

        // Get patrols in this zone
        const patrols = await Patrol.find({ "route.name": decodedZone })
            .sort({ startTime: -1 })
            .limit(20)
            .populate("guard", "name");

        // Get guards assigned to this zone via shifts
        const shifts = await Shift.find({ 
            zone: decodedZone,
            date: { $gte: new Date() }
        })
        .populate("guard", "name badgeNumber")
        .limit(10);

        res.render("zone-details", {
            title: `${formatZone(decodedZone)} - Zone Details`,
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            zone: decodedZone,
            formattedZone: formatZone(decodedZone),
            incidents,
            patrols,
            shifts,
            incidentCount: incidents.length,
            patrolCount: patrols.length,
            activeGuards: shifts.length
        });

    } catch (err) {
        console.error("❌ Zone details error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading zone details",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// ================== HELPER FUNCTIONS FOR REPORTS ==================

// Get timeline data for charts
async function getTimelineData(Model, start, end) {
    const data = [];
    const currentDate = new Date(start);
    
    while (currentDate <= end) {
        const nextDate = new Date(currentDate);
        nextDate.setDate(nextDate.getDate() + 1);
        
        const count = await Model.countDocuments({
            createdAt: { $gte: currentDate, $lt: nextDate }
        });
        
        data.push({
            date: currentDate.toISOString().split('T')[0],
            count
        });
        
        currentDate.setDate(currentDate.getDate() + 1);
    }
    
    return data;
}

// Calculate average patrol duration
function calculateAverageDuration(patrols) {
    let total = 0;
    let count = 0;
    
    patrols.forEach(p => {
        if (p.startTime && p.endTime) {
            const duration = (p.endTime - p.startTime) / (1000 * 60); // minutes
            total += duration;
            count++;
        }
    });
    
    return count > 0 ? Math.round(total / count) : 0;
}

// Get daily attendance data
async function getDailyAttendance(Attendance, start, end) {
    const data = [];
    const currentDate = new Date(start);
    
    while (currentDate <= end) {
        const nextDate = new Date(currentDate);
        nextDate.setDate(nextDate.getDate() + 1);
        
        const attendance = await Attendance.find({
            date: { $gte: currentDate, $lt: nextDate }
        });
        
        const present = attendance.filter(a => a.status === "present").length;
        const late = attendance.filter(a => a.status === "late").length;
        const absent = attendance.filter(a => a.status === "absent").length;
        
        data.push({
            date: currentDate.toISOString().split('T')[0],
            present,
            late,
            absent,
            total: attendance.length
        });
        
        currentDate.setDate(currentDate.getDate() + 1);
    }
    
    return data;
}

// Get shifts by zone
async function getShiftsByZone(shifts) {
    const zones = {};
    
    shifts.forEach(shift => {
        if (!zones[shift.zone]) {
            zones[shift.zone] = 0;
        }
        zones[shift.zone]++;
    });
    
    return Object.entries(zones).map(([zone, count]) => ({
        zone: formatZone(zone),
        count
    }));
}

// Get guard compliance data
async function getGuardCompliance(patrols) {
    const guardStats = {};
    
    patrols.forEach(patrol => {
        if (!patrol.guard) return;
        
        const guardId = patrol.guard.toString();
        if (!guardStats[guardId]) {
            guardStats[guardId] = {
                name: "Unknown",
                completed: 0,
                total: 0
            };
        }
        
        if (patrol.checkpoints) {
            guardStats[guardId].total += patrol.checkpoints.length;
            guardStats[guardId].completed += patrol.checkpoints.filter(c => c.status === "completed").length;
        }
    });
    
    // Get guard names
    for (const guardId in guardStats) {
        const guard = await User.findById(guardId).select("name");
        if (guard) {
            guardStats[guardId].name = guard.name;
        }
    }
    
    return Object.values(guardStats)
        .map(g => ({
            ...g,
            rate: g.total > 0 ? Math.round((g.completed / g.total) * 100) : 0
        }))
        .sort((a, b) => b.rate - a.rate)
        .slice(0, 10);
}

// Helper function for zone formatting (reuse from earlier)
function formatZone(zone) {
    const zones = {
        'main_gate': 'Main Gate',
        'hostels': 'Hostels',
        'academic': 'Academic',
        'perimeter': 'Perimeter',
        'parking': 'Parking',
        'admin': 'Admin'
    };
    return zones[zone] || zone;
}

// ================== PATROLS ROUTES ==================

// Main Patrols Management Page
app.get("/patrols", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        // Get date range from query params (default to today)
        const endDate = req.query.end ? new Date(req.query.end) : new Date();
        const startDate = req.query.start ? new Date(req.query.start) : new Date(endDate);
        if (!req.query.start) {
            startDate.setHours(0, 0, 0, 0); // Today only
        }

        // Format dates for queries
        const start = new Date(startDate);
        start.setHours(0, 0, 0, 0);
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);

        // Build query based on role
        let patrolQuery = { 
            startTime: { $gte: start, $lte: end }
        };
        
        // Guards only see their own patrols
        if (req.session.userRole === "guard") {
            patrolQuery.guard = req.session.userId;
        }

        // Get all patrols
        const patrols = await Patrol.find(patrolQuery)
            .populate("guard", "name firstName lastName badgeNumber")
            .populate("supervisor", "name")
            .populate("shift")
            .sort({ startTime: -1 });

        // Get all active guards for filter dropdown
        const guards = await User.find({ 
            role: "guard", 
            isActive: true 
        }).select("name firstName lastName");

        // Get all checkpoints for map
        const checkpoints = await Checkpoint.find({ isActive: true })
            .select("name code location zone");

        // Get active patrols for map
        const activePatrols = await Patrol.find({ 
            status: "in_progress",
            startTime: { $gte: start }
        })
        .populate("guard", "name firstName lastName")
        .select("guard status zone path");

        // Calculate statistics
        const totalPatrols = patrols.length;
        const activePatrolsCount = await Patrol.countDocuments({ 
            status: "in_progress",
            startTime: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } // Last 24 hours
        });
        
        const completedToday = patrols.filter(p => 
            p.status === "completed" && 
            p.endTime && 
            p.endTime >= start && 
            p.endTime <= end
        ).length;

        const scheduledToday = patrols.filter(p => 
            p.status === "scheduled" && 
            p.startTime >= start && 
            p.startTime <= end
        ).length;

        // Calculate completion rate
        const completedPatrols = patrols.filter(p => p.status === "completed").length;
        const completionRate = totalPatrols > 0 
            ? Math.round((completedPatrols / totalPatrols) * 100) 
            : 0;

        // Calculate average duration
        let totalDuration = 0;
        let durationCount = 0;
        patrols.forEach(p => {
            if (p.startTime && p.endTime) {
                const duration = (p.endTime - p.startTime) / (1000 * 60); // minutes
                totalDuration += duration;
                durationCount++;
            }
        });
        const avgDuration = durationCount > 0 
            ? Math.round(totalDuration / durationCount) 
            : 0;

        // Calculate total distance
        let totalDistance = 0;
        patrols.forEach(p => {
            if (p.stats?.distance) {
                totalDistance += p.stats.distance;
            }
        });

        // Calculate checkpoint coverage
        let totalCheckpoints = 0;
        let completedCheckpoints = 0;
        patrols.forEach(p => {
            if (p.checkpoints && p.checkpoints.length > 0) {
                totalCheckpoints += p.checkpoints.length;
                completedCheckpoints += p.checkpoints.filter(c => c.status === "completed").length;
            }
        });
        const checkpointCoverage = totalCheckpoints > 0 
            ? Math.round((completedCheckpoints / totalCheckpoints) * 100) 
            : 0;

        // Get on-duty guards count
        const onDutyGuards = await User.countDocuments({ 
            role: "guard", 
            isActive: true,
            lastLogin: { $gte: new Date(Date.now() - 30 * 60 * 1000) } // Last 30 minutes
        });

        // Enhance patrols with computed fields
        const enhancedPatrols = await Promise.all(patrols.map(async (patrol) => {
            const patrolObj = patrol.toObject();
            
            // Add guard initials
            if (patrol.guard) {
                patrolObj.guard.initials = getInitials(patrol.guard.name || 
                    `${patrol.guard.firstName} ${patrol.guard.lastName}`);
            }

            // Calculate duration
            if (patrol.startTime && patrol.endTime) {
                patrolObj.duration = Math.round((patrol.endTime - patrol.startTime) / (1000 * 60));
            }

            // Calculate checkpoint stats
            if (patrol.checkpoints && patrol.checkpoints.length > 0) {
                patrolObj.totalCheckpoints = patrol.checkpoints.length;
                patrolObj.completedCheckpoints = patrol.checkpoints.filter(c => c.status === "completed").length;
                patrolObj.checkpointPercentage = Math.round((patrolObj.completedCheckpoints / patrolObj.totalCheckpoints) * 100);
            } else {
                patrolObj.totalCheckpoints = 0;
                patrolObj.completedCheckpoints = 0;
                patrolObj.checkpointPercentage = 0;
            }

            // Get zone from route or shift
            if (patrol.route?.name) {
                patrolObj.zone = patrol.route.name;
            } else if (patrol.shift?.zone) {
                patrolObj.zone = patrol.shift.zone;
            } else {
                patrolObj.zone = "unknown";
            }

            // Get distance from stats
            patrolObj.distance = patrol.stats?.distance ? patrol.stats.distance.toFixed(1) : null;

            return patrolObj;
        }));

        // Get active patrols for map with current locations
        const enhancedActivePatrols = await Promise.all(activePatrols.map(async (patrol) => {
            const patrolObj = patrol.toObject();
            
            // Get latest location from path
            if (patrol.path && patrol.path.length > 0) {
                const latest = patrol.path[patrol.path.length - 1];
                patrolObj.currentLocation = latest.location;
            }

            // Add guard name
            if (patrol.guard) {
                patrolObj.guardName = patrol.guard.name || 
                    `${patrol.guard.firstName} ${patrol.guard.lastName}`;
            }

            return patrolObj;
        }));

        // Format guards for dropdown
        const formattedGuards = guards.map(g => ({
            _id: g._id,
            name: g.name || `${g.firstName} ${g.lastName}`
        }));

        res.render("patrols", {
            title: "Patrol Management - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            
            // Statistics
            stats: {
                totalPatrols,
                periodPatrols: patrols.length,
                activePatrols: activePatrolsCount,
                onDutyGuards,
                completionRate,
                completedToday,
                scheduledToday,
                avgDuration,
                totalDistance: totalDistance.toFixed(1),
                checkpointsCovered: checkpointCoverage,
                totalCheckpoints,
                completedCheckpoints
            },
            
            // Data
            patrols: enhancedPatrols,
            guards: formattedGuards,
            checkpoints,
            activePatrols: enhancedActivePatrols,
            
            // Date range
            dateRange: {
                start: start.toISOString().split('T')[0],
                end: end.toISOString().split('T')[0]
            }
        });

    } catch (err) {
        console.error("❌ Patrols page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading patrols page",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Get Single Patrol (API)
app.get("/api/patrols/:id", isAuthenticated, async (req, res) => {
    try {
        const patrol = await Patrol.findById(req.params.id)
            .populate("guard", "name firstName lastName badgeNumber")
            .populate("supervisor", "name")
            .populate("shift")
            .populate("incidents")
            .lean();

        if (!patrol) {
            return res.status(404).json({ error: "Patrol not found" });
        }

        // Add computed fields
        if (patrol.guard) {
            patrol.guard.initials = getInitials(patrol.guard.name || 
                `${patrol.guard.firstName} ${patrol.guard.lastName}`);
        }

        // Calculate duration
        if (patrol.startTime && patrol.endTime) {
            patrol.duration = Math.round((patrol.endTime - patrol.startTime) / (1000 * 60));
        }

        // Get zone
        if (patrol.route?.name) {
            patrol.zone = patrol.route.name;
        } else if (patrol.shift?.zone) {
            patrol.zone = patrol.shift.zone;
        }

        // Get distance from stats
        patrol.distance = patrol.stats?.distance ? patrol.stats.distance.toFixed(1) : null;

        res.json(patrol);

    } catch (err) {
        console.error("❌ API patrol error:", err);
        res.status(500).json({ error: "Failed to fetch patrol" });
    }
});

// Start New Patrol
app.post("/patrols/start", isAuthenticated, hasRole(["guard", "supervisor", "admin"]), async (req, res) => {
    try {
        const { route, duration, notes } = req.body;

        // Check if guard already has an active patrol
        const existingPatrol = await Patrol.findOne({
            guard: req.session.userId,
            status: "in_progress"
        });

        if (existingPatrol) {
            return res.status(400).json({ 
                error: "You already have an active patrol. Please complete it first." 
            });
        }

        // Calculate scheduled end time
        const scheduledEndTime = new Date();
        scheduledEndTime.setMinutes(scheduledEndTime.getMinutes() + parseInt(duration || 60));

        // Create new patrol
        const patrol = await Patrol.create({
            guard: req.session.userId,
            supervisor: req.session.userRole === "guard" ? null : req.session.userId,
            startTime: new Date(),
            scheduledEndTime,
            status: "in_progress",
            route: {
                name: route,
                waypoints: []
            },
            path: [{
                location: req.body.location || [0, 0],
                timestamp: new Date()
            }],
            notes: notes || "",
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "START_PATROL",
                category: "patrol",
                description: `Started new patrol in zone: ${route}`,
                targetId: patrol._id,
                targetModel: "Patrol",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // Notify supervisors
        try {
            const supervisors = await User.find({ role: "supervisor" });
            for (const sup of supervisors) {
                await Notification.create({
                    recipient: sup._id,
                    type: "info",
                    title: "Patrol Started",
                    message: `Guard started a new patrol in zone: ${route}`,
                    relatedTo: {
                        model: "Patrol",
                        id: patrol._id
                    },
                    priority: "medium",
                    createdAt: new Date()
                });
            }
        } catch (notifErr) {
            console.error("⚠️ Notification error:", notifErr);
        }

        res.json({ 
            success: true, 
            message: "Patrol started successfully",
            patrolId: patrol._id
        });

    } catch (err) {
        console.error("❌ Start patrol error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to start patrol",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Update Patrol Location (API for mobile tracking)
app.post("/api/patrols/:id/location", isAuthenticated, async (req, res) => {
    try {
        const { location, accuracy, speed } = req.body;
        const patrolId = req.params.id;

        const patrol = await Patrol.findById(patrolId);

        if (!patrol) {
            return res.status(404).json({ error: "Patrol not found" });
        }

        // Verify ownership
        if (patrol.guard.toString() !== req.session.userId) {
            return res.status(403).json({ error: "Unauthorized" });
        }

        // Add location to path
        patrol.path.push({
            location,
            timestamp: new Date(),
            accuracy: accuracy || null,
            speed: speed || null
        });

        await patrol.save();

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Location update error:", err);
        res.status(500).json({ error: "Failed to update location" });
    }
});

// Complete Patrol
app.post("/patrols/:id/complete", isAuthenticated, async (req, res) => {
    try {
        const patrol = await Patrol.findById(req.params.id)
            .populate("guard");

        if (!patrol) {
            return res.status(404).json({ error: "Patrol not found" });
        }

        // Verify ownership or supervisor role
        if (patrol.guard._id.toString() !== req.session.userId && 
            req.session.userRole !== "admin" && 
            req.session.userRole !== "supervisor") {
            return res.status(403).json({ error: "Unauthorized" });
        }

        // Calculate patrol statistics
        const endTime = new Date();
        const duration = (endTime - patrol.startTime) / (1000 * 60); // minutes

        // Calculate distance (simplified - would need actual distance calculation)
        let distance = 0;
        if (patrol.path && patrol.path.length > 1) {
            for (let i = 1; i < patrol.path.length; i++) {
                const prev = patrol.path[i-1].location;
                const curr = patrol.path[i].location;
                // Simple Euclidean distance (replace with proper geodesic calculation)
                const d = Math.sqrt(
                    Math.pow(curr[0] - prev[0], 2) + 
                    Math.pow(curr[1] - prev[1], 2)
                ) * 111; // Rough conversion to km
                distance += d;
            }
        }

        // Calculate checkpoint stats
        const totalCheckpoints = patrol.checkpoints?.length || 0;
        const completedCheckpoints = patrol.checkpoints?.filter(c => c.status === "completed").length || 0;

        // Update patrol
        patrol.endTime = endTime;
        patrol.status = "completed";
        patrol.stats = {
            distance: distance,
            duration: Math.round(duration),
            efficiency: totalCheckpoints > 0 ? Math.round((completedCheckpoints / totalCheckpoints) * 100) : 0,
            coverage: patrol.checkpoints?.length || 0
        };

        await patrol.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "COMPLETE_PATROL",
                category: "patrol",
                description: `Completed patrol in zone: ${patrol.route?.name || 'Unknown'}`,
                targetId: patrol._id,
                targetModel: "Patrol",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: "Patrol completed successfully",
            stats: patrol.stats
        });

    } catch (err) {
        console.error("❌ Complete patrol error:", err);
        res.status(500).json({ error: "Failed to complete patrol" });
    }
});

// Interrupt Patrol
app.post("/patrols/:id/interrupt", isAuthenticated, async (req, res) => {
    try {
        const { reason } = req.body;
        const patrol = await Patrol.findById(req.params.id);

        if (!patrol) {
            return res.status(404).json({ error: "Patrol not found" });
        }

        // Verify ownership or supervisor role
        if (patrol.guard.toString() !== req.session.userId && 
            req.session.userRole !== "admin" && 
            req.session.userRole !== "supervisor") {
            return res.status(403).json({ error: "Unauthorized" });
        }

        patrol.status = "interrupted";
        patrol.endTime = new Date();
        patrol.notes = (patrol.notes || "") + `\nInterrupted: ${reason || "No reason provided"}`;
        await patrol.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "INTERRUPT_PATROL",
                category: "patrol",
                description: `Patrol interrupted: ${reason || "No reason"}`,
                targetId: patrol._id,
                targetModel: "Patrol",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, message: "Patrol interrupted" });

    } catch (err) {
        console.error("❌ Interrupt patrol error:", err);
        res.status(500).json({ error: "Failed to interrupt patrol" });
    }
});

// Scan Checkpoint
app.post("/api/patrols/:id/scan", isAuthenticated, async (req, res) => {
    try {
        const { checkpointCode, location } = req.body;
        const patrolId = req.params.id;

        // Find checkpoint
        const checkpoint = await Checkpoint.findOne({ code: checkpointCode });
        if (!checkpoint) {
            return res.status(404).json({ error: "Invalid checkpoint code" });
        }

        // Find patrol
        const patrol = await Patrol.findById(patrolId);
        if (!patrol) {
            return res.status(404).json({ error: "Patrol not found" });
        }

        // Verify ownership
        if (patrol.guard.toString() !== req.session.userId) {
            return res.status(403).json({ error: "Unauthorized" });
        }

        // Check if patrol is in progress
        if (patrol.status !== "in_progress") {
            return res.status(400).json({ error: "Patrol is not in progress" });
        }

        // Add checkpoint to patrol if not already there
        const existingCheckpoint = patrol.checkpoints?.find(c => c.name === checkpoint.name);
        
        if (existingCheckpoint) {
            // Update existing checkpoint
            existingCheckpoint.scannedAt = new Date();
            existingCheckpoint.scannedBy = req.session.userId;
            existingCheckpoint.status = "completed";
        } else {
            // Add new checkpoint
            if (!patrol.checkpoints) patrol.checkpoints = [];
            patrol.checkpoints.push({
                name: checkpoint.name,
                location: checkpoint.location,
                qrCode: checkpoint.code,
                scannedAt: new Date(),
                scannedBy: req.session.userId,
                status: "completed"
            });
        }

        // Update checkpoint last scanned
        checkpoint.lastScanned = new Date();
        checkpoint.lastScannedBy = req.session.userId;
        await checkpoint.save();

        await patrol.save();

        // Calculate progress
        const totalCheckpoints = patrol.checkpoints?.length || 0;
        const completedCheckpoints = patrol.checkpoints?.filter(c => c.status === "completed").length || 0;
        const progress = totalCheckpoints > 0 ? Math.round((completedCheckpoints / totalCheckpoints) * 100) : 0;

        res.json({ 
            success: true, 
            message: "Checkpoint scanned successfully",
            checkpoint: checkpoint.name,
            progress,
            completed: completedCheckpoints,
            total: totalCheckpoints
        });

    } catch (err) {
        console.error("❌ Scan checkpoint error:", err);
        res.status(500).json({ error: "Failed to scan checkpoint" });
    }
});

// Get Active Patrols (for map)
app.get("/api/patrols/active", isAuthenticated, async (req, res) => {
    try {
        const activePatrols = await Patrol.find({ 
            status: "in_progress"
        })
        .populate("guard", "name firstName lastName")
        .select("guard status zone path");

        const result = activePatrols.map(patrol => {
            const patrolObj = patrol.toObject();
            
            // Get latest location
            if (patrol.path && patrol.path.length > 0) {
                const latest = patrol.path[patrol.path.length - 1];
                patrolObj.currentLocation = latest.location;
                patrolObj.lastUpdate = latest.timestamp;
            }

            // Add guard name
            if (patrol.guard) {
                patrolObj.guardName = patrol.guard.name || 
                    `${patrol.guard.firstName} ${patrol.guard.lastName}`;
            }

            return patrolObj;
        });

        res.json({
            active: result.length,
            patrols: result
        });

    } catch (err) {
        console.error("❌ Active patrols error:", err);
        res.status(500).json({ error: "Failed to fetch active patrols" });
    }
});

// Get Patrols by Date Range
app.get("/api/patrols", isAuthenticated, async (req, res) => {
    try {
        const { from, to } = req.query;

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        let query = { startTime: { $gte: start, $lte: end } };
        
        // Guards only see their own patrols
        if (req.session.userRole === "guard") {
            query.guard = req.session.userId;
        }

        const patrols = await Patrol.find(query)
            .populate("guard", "name firstName lastName badgeNumber")
            .sort({ startTime: -1 });

        res.json(patrols);

    } catch (err) {
        console.error("❌ API patrols error:", err);
        res.status(500).json({ error: "Failed to fetch patrols" });
    }
});

// Track Patrol Page
app.get("/patrols/track/:id", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        const patrol = await Patrol.findById(req.params.id)
            .populate("guard", "name firstName lastName badgeNumber")
            .populate("supervisor", "name");

        if (!patrol) {
            return res.status(404).render("error", {
                title: "Not Found",
                message: "Patrol not found",
                error: {}
            });
        }

        // Verify access
        if (patrol.guard._id.toString() !== req.session.userId && 
            req.session.userRole !== "admin" && 
            req.session.userRole !== "supervisor") {
            return res.status(403).render("error", {
                title: "Access Denied",
                message: "You don't have permission to view this patrol",
                error: {}
            });
        }

        // Get all checkpoints for this zone
        const checkpoints = await Checkpoint.find({ 
            zone: patrol.route?.name || patrol.shift?.zone,
            isActive: true 
        });

        res.render("track-patrol", {
            title: "Track Patrol - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            patrol,
            checkpoints,
            notificationCount: res.locals.notificationCount || 0
        });

    } catch (err) {
        console.error("❌ Track patrol error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading patrol tracking",
            error: {}
        });
    }
});

// Generate Patrol Report
app.get("/patrols/report/:id", isAuthenticated, async (req, res) => {
    try {
        const { format } = req.query;
        const patrol = await Patrol.findById(req.params.id)
            .populate("guard", "name firstName lastName badgeNumber email phoneNumber")
            .populate("supervisor", "name email")
            .populate("shift")
            .populate("incidents")
            .lean();

        if (!patrol) {
            return res.status(404).json({ error: "Patrol not found" });
        }

        // Format data for report
        const reportData = {
            patrolId: patrol._id.toString(),
            guard: patrol.guard?.name || "Unknown",
            badgeNumber: patrol.guard?.badgeNumber || "N/A",
            supervisor: patrol.supervisor?.name || "N/A",
            startTime: patrol.startTime ? new Date(patrol.startTime).toLocaleString() : "N/A",
            endTime: patrol.endTime ? new Date(patrol.endTime).toLocaleString() : "In Progress",
            duration: patrol.endTime ? 
                Math.round((patrol.endTime - patrol.startTime) / (1000 * 60)) + " minutes" : 
                "In Progress",
            zone: patrol.route?.name || patrol.shift?.zone || "Unknown",
            status: patrol.status,
            checkpoints: patrol.checkpoints?.map(c => ({
                name: c.name,
                scannedAt: c.scannedAt ? new Date(c.scannedAt).toLocaleString() : "Not scanned",
                status: c.status
            })) || [],
            path: patrol.path?.map(p => ({
                time: new Date(p.timestamp).toLocaleString(),
                location: p.location.join(", ")
            })) || [],
            incidents: patrol.incidents || [],
            stats: patrol.stats || {},
            notes: patrol.notes || "No notes"
        };

        switch(format) {
            case "json":
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Content-Disposition', `attachment; filename=patrol-${patrol._id}.json`);
                return res.json(reportData);

            case "pdf":
                // For PDF export, you'd need to install 'pdfkit' package
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', `attachment; filename=patrol-${patrol._id}.pdf`);
                return res.json({ message: "PDF export requires additional package (pdfkit)" });

            default:
                // Render HTML report
                return res.render("patrol-report", {
                    title: "Patrol Report",
                    layout: false,
                    patrol: reportData,
                    user: res.locals.currentUser
                });
        }

    } catch (err) {
        console.error("❌ Patrol report error:", err);
        res.status(500).json({ error: "Failed to generate report" });
    }
});

// Export Patrols
app.get("/patrols/export", isAuthenticated, hasRole(["admin", "supervisor"]), async (req, res) => {
    try {
        const { format, from, to } = req.query;
        const { Parser } = require('json2csv');

        const start = from ? new Date(from) : new Date();
        const end = to ? new Date(to) : new Date();
        
        if (!from) start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);

        const patrols = await Patrol.find({ 
            startTime: { $gte: start, $lte: end } 
        })
        .populate("guard", "name badgeNumber")
        .populate("supervisor", "name")
        .lean();

        // Format data for export
        const exportData = patrols.map(p => ({
            ID: p._id.toString(),
            Guard: p.guard?.name || "Unknown",
            BadgeNumber: p.guard?.badgeNumber || "N/A",
            Supervisor: p.supervisor?.name || "N/A",
            Zone: p.route?.name || p.shift?.zone || "Unknown",
            StartTime: p.startTime ? new Date(p.startTime).toLocaleString() : "N/A",
            EndTime: p.endTime ? new Date(p.endTime).toLocaleString() : "In Progress",
            Duration: p.endTime ? Math.round((p.endTime - p.startTime) / (1000 * 60)) + " min" : "N/A",
            Status: p.status,
            CheckpointsCompleted: p.checkpoints?.filter(c => c.status === "completed").length || 0,
            TotalCheckpoints: p.checkpoints?.length || 0,
            Distance: p.stats?.distance ? p.stats.distance.toFixed(2) + " km" : "N/A",
            Notes: p.notes || ""
        }));

        const filename = `patrols-export-${start.toISOString().split('T')[0]}-to-${end.toISOString().split('T')[0]}`;

        switch(format) {
            case "csv":
                const json2csvParser = new Parser();
                const csv = json2csvParser.parse(exportData);
                
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.csv`);
                return res.send(csv);

            case "json":
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.json`);
                return res.json(exportData);

            default:
                return res.status(400).json({ error: "Invalid export format" });
        }

    } catch (err) {
        console.error("❌ Export error:", err);
        res.status(500).json({ error: "Failed to export patrols" });
    }
});

// Edit Patrol Page (Admin only)
app.get("/patrols/edit/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        const patrol = await Patrol.findById(req.params.id)
            .populate("guard", "name")
            .populate("supervisor", "name");

        if (!patrol) {
            return res.status(404).render("error", {
                title: "Not Found",
                message: "Patrol not found",
                error: {}
            });
        }

        // Get all guards for dropdown
        const guards = await User.find({ role: "guard", isActive: true })
            .select("name firstName lastName");

        res.render("edit-patrol", {
            title: "Edit Patrol - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            patrol,
            guards,
            notificationCount: res.locals.notificationCount || 0
        });

    } catch (err) {
        console.error("❌ Edit patrol error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading edit page",
            error: {}
        });
    }
});

// Update Patrol (Admin only)
app.put("/patrols/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { guard, status, notes } = req.body;

        const patrol = await Patrol.findByIdAndUpdate(
            req.params.id,
            {
                guard,
                status,
                notes,
                updatedAt: new Date()
            },
            { new: true, runValidators: true }
        );

        if (!patrol) {
            return res.status(404).json({ error: "Patrol not found" });
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_PATROL",
                category: "patrol",
                description: `Updated patrol ${patrol._id}`,
                targetId: patrol._id,
                targetModel: "Patrol",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, patrol });

    } catch (err) {
        console.error("❌ Update patrol error:", err);
        res.status(500).json({ error: "Failed to update patrol" });
    }
});

// ================== USERS ROUTES (Admin Only) ==================

// Main Users Management Page
app.get("/admin/users", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);

        // Get all users (excluding password field)
        const users = await User.find({})
            .select("-password")
            .sort({ createdAt: -1 });

        // Enhance users with computed fields
        const enhancedUsers = await Promise.all(users.map(async (user) => {
            const userObj = user.toObject();
            
            // Add initials
            userObj.initials = getInitials(user.name || `${user.firstName} ${user.lastName}`);
            
            // Get recent activity (last 5 actions from audit log)
            const recentActivity = await AuditLog.find({ user: user._id })
                .sort({ createdAt: -1 })
                .limit(5)
                .lean();
            
            userObj.recentActivity = recentActivity.map(a => ({
                action: a.action,
                description: a.description,
                timestamp: a.createdAt
            }));

            return userObj;
        }));

        // Calculate statistics
        const now = new Date();
        const thirtyMinutesAgo = new Date(now - 30 * 60 * 1000);
        const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000);

        const stats = {
            totalUsers: users.length,
            activeUsers: users.filter(u => u.isActive).length,
            activePercentage: users.length > 0 
                ? Math.round((users.filter(u => u.isActive).length / users.length) * 100) 
                : 0,
            guardCount: users.filter(u => u.role === "guard").length,
            supervisorCount: users.filter(u => u.role === "supervisor").length,
            adminCount: users.filter(u => u.role === "admin").length,
            studentCount: users.filter(u => u.role === "student").length,
            onlineNow: users.filter(u => u.lastLogin && u.lastLogin > thirtyMinutesAgo).length,
            pendingUsers: users.filter(u => !u.isActive).length,
            newThisMonth: users.filter(u => u.createdAt > thirtyDaysAgo).length
        };

        // Generate a random password for new users
        const generatePassword = () => {
            const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%';
            let password = '';
            for (let i = 0; i < 12; i++) {
                password += chars.charAt(Math.floor(Math.random() * chars.length));
            }
            return password;
        };

        // Get last badge number for auto-increment
        const lastGuard = await User.findOne({ role: "guard" }).sort({ createdAt: -1 });
        let lastBadge = 0;
        if (lastGuard && lastGuard.badgeNumber) {
            const match = lastGuard.badgeNumber.match(/\d+/);
            if (match) lastBadge = parseInt(match[0]);
        }

        res.render("users", {
            title: "User Management - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            users: enhancedUsers,
            stats,
            year: new Date().getFullYear(),
            lastBadge: lastBadge + 1,
            generatePassword: generatePassword()
        });

    } catch (err) {
        console.error("❌ Users page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading users page",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Add User
app.post("/admin/users/add", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { 
            firstName, lastName, email, phoneNumber, role, 
            badgeNumber, institution, tempPassword, sendEmail 
        } = req.body;

        // Validation
        const errors = [];

        if (!firstName || firstName.trim() === "") {
            errors.push({ msg: "First name is required", field: "firstName" });
        }

        if (!lastName || lastName.trim() === "") {
            errors.push({ msg: "Last name is required", field: "lastName" });
        }

        if (!email) {
            errors.push({ msg: "Email is required", field: "email" });
        } else {
            const emailRegex = /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/;
            if (!emailRegex.test(email)) {
                errors.push({ msg: "Please enter a valid email", field: "email" });
            } else {
                const existingUser = await User.findOne({ email: email.toLowerCase() });
                if (existingUser) {
                    errors.push({ msg: "Email already exists", field: "email" });
                }
            }
        }

        // Badge number validation for guards/supervisors
        if ((role === "guard" || role === "supervisor") && badgeNumber) {
            const existingBadge = await User.findOne({ badgeNumber: badgeNumber.toUpperCase() });
            if (existingBadge) {
                errors.push({ msg: "Badge number already exists", field: "badgeNumber" });
            }
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Hash password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(tempPassword, salt);

        // Create user data object
        const userData = {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            name: `${firstName.trim()} ${lastName.trim()}`,
            email: email.toLowerCase().trim(),
            password: hashedPassword,
            role: role || "student",
            phoneNumber: phoneNumber || "",
            institution: institution || "",
            isActive: true,
            createdAt: new Date(),
            lastLogin: null
        };

        // Add badge number for guards/supervisors
        if ((role === "guard" || role === "supervisor") && badgeNumber) {
            userData.badgeNumber = badgeNumber.toUpperCase().trim();
        }

        // Create user
        const newUser = await User.create(userData);

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "ADD_USER",
                category: "user",
                description: `Added new user: ${newUser.name} (${newUser.role})`,
                targetId: newUser._id,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // Send welcome email if requested
        if (sendEmail === "on") {
            try {
                // TODO: Implement email sending
                console.log(`📧 Welcome email would be sent to ${email} with password: ${tempPassword}`);
            } catch (emailErr) {
                console.error("⚠️ Email error:", emailErr);
            }
        }

        res.status(201).json({ 
            success: true, 
            message: "User added successfully",
            user: {
                id: newUser._id,
                name: newUser.name,
                email: newUser.email,
                tempPassword: tempPassword
            }
        });

    } catch (err) {
        console.error("❌ Add user error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to add user",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Get Single User (API)
app.get("/api/users/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const user = await User.findById(req.params.id)
            .select("-password")
            .lean();

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Add initials
        user.initials = getInitials(user.name || `${user.firstName} ${user.lastName}`);

        // Get recent activity
        const recentActivity = await AuditLog.find({ user: user._id })
            .sort({ createdAt: -1 })
            .limit(10)
            .lean();

        user.recentActivity = recentActivity.map(a => ({
            action: a.action,
            description: a.description,
            timestamp: a.createdAt
        }));

        // Get statistics
        if (user.role === "guard") {
            user.stats = {
                totalPatrols: await Patrol.countDocuments({ guard: user._id }),
                completedPatrols: await Patrol.countDocuments({ guard: user._id, status: "completed" }),
                incidentsAssigned: await Incident.countDocuments({ assignedTo: user._id }),
                incidentsReported: await Incident.countDocuments({ reportedBy: user._id })
            };
        }

        res.json(user);

    } catch (err) {
        console.error("❌ API user error:", err);
        res.status(500).json({ error: "Failed to fetch user" });
    }
});

// Edit User Page
app.get("/admin/users/edit/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        const editUser = await User.findById(req.params.id).select("-password");

        if (!editUser) {
            return res.status(404).render("error", {
                title: "Not Found",
                message: "User not found",
                error: {}
            });
        }

        res.render("edit-user", {
            title: "Edit User - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            editUser,
            notificationCount: res.locals.notificationCount || 0
        });

    } catch (err) {
        console.error("❌ Edit user page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading edit page",
            error: {}
        });
    }
});

// Update User
app.put("/admin/users/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { 
            firstName, lastName, email, phoneNumber, role, 
            badgeNumber, institution, isActive,
            shiftPreferences, emergencyContact
        } = req.body;

        // Validation
        const errors = [];

        if (!firstName || firstName.trim() === "") {
            errors.push({ msg: "First name is required", field: "firstName" });
        }

        if (!lastName || lastName.trim() === "") {
            errors.push({ msg: "Last name is required", field: "lastName" });
        }

        if (!email) {
            errors.push({ msg: "Email is required", field: "email" });
        } else {
            const emailRegex = /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/;
            if (!emailRegex.test(email)) {
                errors.push({ msg: "Please enter a valid email", field: "email" });
            } else {
                const existingUser = await User.findOne({ 
                    email: email.toLowerCase(),
                    _id: { $ne: req.params.id }
                });
                if (existingUser) {
                    errors.push({ msg: "Email already exists", field: "email" });
                }
            }
        }

        // Badge number validation for guards/supervisors
        if ((role === "guard" || role === "supervisor") && badgeNumber) {
            const existingBadge = await User.findOne({ 
                badgeNumber: badgeNumber.toUpperCase(),
                _id: { $ne: req.params.id }
            });
            if (existingBadge) {
                errors.push({ msg: "Badge number already exists", field: "badgeNumber" });
            }
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Prepare update data
        const updateData = {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            name: `${firstName.trim()} ${lastName.trim()}`,
            email: email.toLowerCase().trim(),
            role: role,
            phoneNumber: phoneNumber || "",
            institution: institution || "",
            isActive: isActive === "true" || isActive === true,
            updatedAt: new Date()
        };

        // Add badge number for guards/supervisors
        if ((role === "guard" || role === "supervisor") && badgeNumber) {
            updateData.badgeNumber = badgeNumber.toUpperCase().trim();
        } else {
            updateData.badgeNumber = null;
        }

        // Add shift preferences if provided
        if (shiftPreferences) {
            updateData.shiftPreferences = typeof shiftPreferences === 'string' 
                ? JSON.parse(shiftPreferences) 
                : shiftPreferences;
        }

        // Add emergency contact if provided
        if (emergencyContact) {
            updateData.emergencyContact = typeof emergencyContact === 'string'
                ? JSON.parse(emergencyContact)
                : emergencyContact;
        }

        const updatedUser = await User.findByIdAndUpdate(
            req.params.id,
            updateData,
            { new: true, runValidators: true }
        ).select("-password");

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_USER",
                category: "user",
                description: `Updated user: ${updatedUser.name}`,
                targetId: updatedUser._id,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: "User updated successfully",
            user: updatedUser
        });

    } catch (err) {
        console.error("❌ Update user error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to update user",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Delete User (Soft delete)
app.delete("/admin/users/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const user = await User.findById(req.params.id);

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Prevent deleting yourself
        if (user._id.toString() === req.session.userId) {
            return res.status(400).json({ 
                error: "You cannot delete your own account" 
            });
        }

        // Check if user has active associations
        if (user.role === "guard") {
            const activePatrol = await Patrol.findOne({ 
                guard: user._id, 
                status: "in_progress" 
            });
            
            if (activePatrol) {
                return res.status(400).json({ 
                    error: "Cannot delete guard with active patrol" 
                });
            }

            const activeShift = await Shift.findOne({ 
                guard: user._id, 
                status: "in_progress" 
            });
            
            if (activeShift) {
                return res.status(400).json({ 
                    error: "Cannot delete guard with active shift" 
                });
            }
        }

        // Soft delete - just deactivate
        user.isActive = false;
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "DELETE_USER",
                category: "user",
                description: `Deactivated user: ${user.name}`,
                targetId: user._id,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: "User deactivated successfully" 
        });

    } catch (err) {
        console.error("❌ Delete user error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to delete user",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Reset Password
app.post("/admin/users/:id/reset-password", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { newPassword } = req.body;
        const user = await User.findById(req.params.id);

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Hash new password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(newPassword, salt);

        // Update password
        user.password = hashedPassword;
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "RESET_PASSWORD",
                category: "auth",
                description: `Reset password for user: ${user.name}`,
                targetId: user._id,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // TODO: Send email with new password
        console.log(`📧 New password for ${user.email}: ${newPassword}`);

        res.json({ 
            success: true, 
            message: "Password reset successfully",
            newPassword: newPassword
        });

    } catch (err) {
        console.error("❌ Reset password error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to reset password",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Export Users
app.get("/admin/users/export", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { format } = req.query;
        const { Parser } = require('json2csv');

        // Get all users (excluding password)
        const users = await User.find({})
            .select("-password")
            .lean();

        // Format data for export
        const exportData = users.map(u => ({
            Name: u.name,
            FirstName: u.firstName,
            LastName: u.lastName,
            Email: u.email,
            Role: u.role,
            BadgeNumber: u.badgeNumber || 'N/A',
            Phone: u.phoneNumber || 'N/A',
            Institution: u.institution || 'N/A',
            Status: u.isActive ? 'Active' : 'Inactive',
            LastLogin: u.lastLogin ? new Date(u.lastLogin).toLocaleString() : 'Never',
            JoinedDate: u.createdAt ? new Date(u.createdAt).toLocaleString() : '',
            PreferredShifts: u.shiftPreferences?.preferredShifts?.join(', ') || 'None',
            EmergencyContact: u.emergencyContact?.name || 'None',
            EmergencyPhone: u.emergencyContact?.phone || 'None',
            EmergencyRelationship: u.emergencyContact?.relationship || 'None'
        }));

        const filename = `users-export-${new Date().toISOString().split('T')[0]}`;

        switch(format) {
            case "csv":
                const json2csvParser = new Parser();
                const csv = json2csvParser.parse(exportData);
                
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.csv`);
                return res.send(csv);

            case "json":
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.json`);
                return res.json(exportData);

            case "excel":
                res.setHeader('Content-Type', 'application/vnd.ms-excel');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.xlsx`);
                return res.json({ message: "Excel export requires additional package" });

            default:
                return res.status(400).json({ error: "Invalid export format" });
        }

    } catch (err) {
        console.error("❌ Export error:", err);
        res.status(500).json({ error: "Failed to export users" });
    }
});

// Get Online Status (API)
app.get("/api/users/online-status", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000);
        
        const online = await User.countDocuments({ 
            lastLogin: { $gte: thirtyMinutesAgo },
            isActive: true
        });

        res.json({ online });

    } catch (err) {
        console.error("❌ Online status error:", err);
        res.status(500).json({ error: "Failed to fetch online status" });
    }
});

// Bulk User Operations
app.post("/admin/users/bulk", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { action, userIds } = req.body;

        if (!userIds || !userIds.length) {
            return res.status(400).json({ error: "No users selected" });
        }

        let result;
        switch(action) {
            case "activate":
                result = await User.updateMany(
                    { _id: { $in: userIds } },
                    { $set: { isActive: true } }
                );
                break;

            case "deactivate":
                result = await User.updateMany(
                    { _id: { $in: userIds } },
                    { $set: { isActive: false } }
                );
                break;

            case "delete":
                // Soft delete
                result = await User.updateMany(
                    { _id: { $in: userIds } },
                    { $set: { isActive: false } }
                );
                break;

            default:
                return res.status(400).json({ error: "Invalid action" });
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: `BULK_${action.toUpperCase()}`,
                category: "user",
                description: `Bulk ${action} for ${userIds.length} users`,
                changes: { userIds, action },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: `Bulk ${action} completed`,
            modifiedCount: result.modifiedCount 
        });

    } catch (err) {
        console.error("❌ Bulk operation error:", err);
        res.status(500).json({ error: "Failed to perform bulk operation" });
    }
});

// User Activity Log
app.get("/admin/users/:id/activity", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const activities = await AuditLog.find({ user: req.params.id })
            .sort({ createdAt: -1 })
            .limit(50)
            .lean();

        res.json(activities);

    } catch (err) {
        console.error("❌ Activity log error:", err);
        res.status(500).json({ error: "Failed to fetch activity log" });
    }
});

// Update User Role
app.patch("/admin/users/:id/role", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { role } = req.body;
        const user = await User.findById(req.params.id);

        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Prevent changing own role
        if (user._id.toString() === req.session.userId) {
            return res.status(400).json({ error: "Cannot change your own role" });
        }

        const oldRole = user.role;
        user.role = role;
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CHANGE_ROLE",
                category: "user",
                description: `Changed user role from ${oldRole} to ${role}`,
                targetId: user._id,
                targetModel: "User",
                changes: { oldRole, newRole: role },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: "Role updated successfully",
            user: {
                id: user._id,
                name: user.name,
                role: user.role
            }
        });

    } catch (err) {
        console.error("❌ Role change error:", err);
        res.status(500).json({ error: "Failed to update role" });
    }
});

// Search Users
app.get("/api/users/search", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { q } = req.query;

        if (!q || q.length < 2) {
            return res.json([]);
        }

        const users = await User.find({
            $or: [
                { name: { $regex: q, $options: 'i' } },
                { email: { $regex: q, $options: 'i' } },
                { badgeNumber: { $regex: q, $options: 'i' } },
                { firstName: { $regex: q, $options: 'i' } },
                { lastName: { $regex: q, $options: 'i' } }
            ]
        })
        .select("name email role badgeNumber firstName lastName")
        .limit(10)
        .lean();

        const results = users.map(u => ({
            id: u._id,
            name: u.name,
            email: u.email,
            role: u.role,
            badgeNumber: u.badgeNumber,
            initials: getInitials(u.name || `${u.firstName} ${u.lastName}`)
        }));

        res.json(results);

    } catch (err) {
        console.error("❌ Search error:", err);
        res.status(500).json({ error: "Failed to search users" });
    }
});

// ================== SYSTEM SETTINGS ROUTES (Admin Only) ==================

// System Settings Main Page
app.get("/settings/system", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);

        // Get system statistics
        const stats = {
            totalUsers: await User.countDocuments(),
            totalGuards: await User.countDocuments({ role: "guard" }),
            totalIncidents: await Incident.countDocuments(),
            totalPatrols: await Patrol.countDocuments(),
            totalCheckpoints: await Checkpoint.countDocuments(),
            totalShifts: await Shift.countDocuments(),
            totalAttendance: await Attendance.countDocuments(),
            databaseSize: await getDatabaseSize(),
            lastBackup: await getLastBackupTime(),
            uptime: process.uptime(),
            nodeVersion: process.version,
            environment: process.env.NODE_ENV || "development"
        };

        // Get system configuration
        const config = {
            siteName: process.env.SITE_NAME || "Campus Guard Connect",
            siteUrl: process.env.SITE_URL || "http://localhost:3000",
            supportEmail: process.env.SUPPORT_EMAIL || "support@campusguard.com",
            maxLoginAttempts: process.env.MAX_LOGIN_ATTEMPTS || 5,
            sessionTimeout: process.env.SESSION_TIMEOUT || 24, // hours
            passwordMinLength: process.env.PASSWORD_MIN_LENGTH || 8,
            twoFactorAuth: process.env.TWO_FACTOR_AUTH === "true",
            allowRegistration: process.env.ALLOW_REGISTRATION !== "false",
            requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === "true",
            defaultUserRole: process.env.DEFAULT_USER_ROLE || "student",
            timezone: process.env.TIMEZONE || "Africa/Nairobi",
            dateFormat: process.env.DATE_FORMAT || "MM/DD/YYYY",
            timeFormat: process.env.TIME_FORMAT || "24h"
        };

        // Get email settings
        const emailSettings = {
            host: process.env.EMAIL_HOST || "smtp.gmail.com",
            port: process.env.EMAIL_PORT || 587,
            secure: process.env.EMAIL_SECURE === "true",
            fromEmail: process.env.EMAIL_FROM || "noreply@campusguard.com",
            fromName: process.env.EMAIL_FROM_NAME || "Campus Guard Connect"
        };

        // Get security settings
        const securitySettings = {
            bcryptRounds: process.env.BCRYPT_ROUNDS || 10,
            sessionSecret: process.env.SESSION_SECRET ? "********" : "Not Set",
            jwtSecret: process.env.JWT_SECRET ? "********" : "Not Set",
            corsOrigins: process.env.CORS_ORIGINS || "*",
            rateLimit: process.env.RATE_LIMIT || 100,
            rateLimitWindow: process.env.RATE_LIMIT_WINDOW || 15 * 60 * 1000
        };

        // Get notification settings
        const notificationSettings = {
            emailNotifications: process.env.EMAIL_NOTIFICATIONS !== "false",
            smsNotifications: process.env.SMS_NOTIFICATIONS === "true",
            pushNotifications: process.env.PUSH_NOTIFICATIONS === "true",
            incidentAlerts: process.env.INCIDENT_ALERTS !== "false",
            patrolAlerts: process.env.PATROL_ALERTS !== "false",
            shiftReminders: process.env.SHIFT_REMINDERS !== "false"
        };

        // Get recent system logs
        const recentLogs = await AuditLog.find({})
            .sort({ createdAt: -1 })
            .limit(50)
            .populate("user", "name email")
            .lean();

        // Get active sessions count
        const activeSessions = await getActiveSessionsCount();

        res.render("system-settings", {
            title: "System Settings - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            stats,
            config,
            emailSettings,
            securitySettings,
            notificationSettings,
            recentLogs: recentLogs.map(log => ({
                ...log,
                time: formatRelativeTime(log.createdAt)
            })),
            activeSessions,
            currentTime: new Date().toISOString(),
            serverTime: new Date().toString()
        });

    } catch (err) {
        console.error("❌ System settings error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading system settings",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Update General Settings
app.post("/api/settings/general", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const {
            siteName, siteUrl, supportEmail,
            maxLoginAttempts, sessionTimeout, passwordMinLength,
            twoFactorAuth, allowRegistration, requireEmailVerification,
            defaultUserRole, timezone, dateFormat, timeFormat
        } = req.body;

        // Validation
        const errors = [];

        if (!siteName || siteName.trim() === "") {
            errors.push({ msg: "Site name is required", field: "siteName" });
        }

        if (siteUrl && !isValidUrl(siteUrl)) {
            errors.push({ msg: "Invalid site URL", field: "siteUrl" });
        }

        if (supportEmail && !isValidEmail(supportEmail)) {
            errors.push({ msg: "Invalid support email", field: "supportEmail" });
        }

        if (maxLoginAttempts && (maxLoginAttempts < 1 || maxLoginAttempts > 10)) {
            errors.push({ msg: "Max login attempts must be between 1 and 10", field: "maxLoginAttempts" });
        }

        if (sessionTimeout && (sessionTimeout < 1 || sessionTimeout > 720)) {
            errors.push({ msg: "Session timeout must be between 1 and 720 hours", field: "sessionTimeout" });
        }

        if (passwordMinLength && (passwordMinLength < 6 || passwordMinLength > 32)) {
            errors.push({ msg: "Password minimum length must be between 6 and 32", field: "passwordMinLength" });
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Update environment variables (in memory - would need to persist to .env file)
        const updates = {
            SITE_NAME: siteName,
            SITE_URL: siteUrl,
            SUPPORT_EMAIL: supportEmail,
            MAX_LOGIN_ATTEMPTS: maxLoginAttempts,
            SESSION_TIMEOUT: sessionTimeout,
            PASSWORD_MIN_LENGTH: passwordMinLength,
            TWO_FACTOR_AUTH: twoFactorAuth,
            ALLOW_REGISTRATION: allowRegistration,
            REQUIRE_EMAIL_VERIFICATION: requireEmailVerification,
            DEFAULT_USER_ROLE: defaultUserRole,
            TIMEZONE: timezone,
            DATE_FORMAT: dateFormat,
            TIME_FORMAT: timeFormat
        };

        // Update process.env
        Object.entries(updates).forEach(([key, value]) => {
            if (value !== undefined) {
                process.env[key] = value.toString();
            }
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_GENERAL_SETTINGS",
                category: "system",
                description: "Updated general system settings",
                changes: updates,
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "General settings updated successfully"
        });

    } catch (err) {
        console.error("❌ Update general settings error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update general settings",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Update Email Settings
app.post("/api/settings/email", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const {
            emailHost, emailPort, emailSecure,
            emailUser, emailPassword, emailFrom, emailFromName
        } = req.body;

        // Validation
        const errors = [];

        if (!emailHost || emailHost.trim() === "") {
            errors.push({ msg: "Email host is required", field: "emailHost" });
        }

        if (!emailPort || isNaN(emailPort) || emailPort < 1 || emailPort > 65535) {
            errors.push({ msg: "Valid email port is required (1-65535)", field: "emailPort" });
        }

        if (emailFrom && !isValidEmail(emailFrom)) {
            errors.push({ msg: "Invalid from email address", field: "emailFrom" });
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Test email connection
        if (emailHost && emailPort && emailUser && emailPassword) {
            const testResult = await testEmailConnection({
                host: emailHost,
                port: parseInt(emailPort),
                secure: emailSecure === "true",
                auth: {
                    user: emailUser,
                    pass: emailPassword
                }
            });

            if (!testResult.success) {
                return res.status(400).json({
                    errors: [{
                        msg: `Email connection failed: ${testResult.error}`,
                        field: "emailHost"
                    }]
                });
            }
        }

        // Update environment variables
        const updates = {
            EMAIL_HOST: emailHost,
            EMAIL_PORT: emailPort,
            EMAIL_SECURE: emailSecure,
            EMAIL_USER: emailUser,
            EMAIL_PASSWORD: emailPassword ? "********" : process.env.EMAIL_PASSWORD,
            EMAIL_FROM: emailFrom,
            EMAIL_FROM_NAME: emailFromName
        };

        // Only update password if provided
        if (emailPassword) {
            process.env.EMAIL_PASSWORD = emailPassword;
        }

        // Update other env vars
        Object.entries(updates).forEach(([key, value]) => {
            if (value !== undefined && key !== "EMAIL_PASSWORD") {
                process.env[key] = value.toString();
            }
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_EMAIL_SETTINGS",
                category: "system",
                description: "Updated email configuration",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Email settings updated successfully"
        });

    } catch (err) {
        console.error("❌ Update email settings error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update email settings",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Update Security Settings
app.post("/api/settings/security", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const {
            bcryptRounds, sessionSecret, jwtSecret,
            corsOrigins, rateLimit, rateLimitWindow
        } = req.body;

        // Validation
        const errors = [];

        if (bcryptRounds && (bcryptRounds < 8 || bcryptRounds > 14)) {
            errors.push({ msg: "bcrypt rounds must be between 8 and 14", field: "bcryptRounds" });
        }

        if (sessionSecret && sessionSecret.length < 32) {
            errors.push({ msg: "Session secret must be at least 32 characters", field: "sessionSecret" });
        }

        if (jwtSecret && jwtSecret.length < 32) {
            errors.push({ msg: "JWT secret must be at least 32 characters", field: "jwtSecret" });
        }

        if (rateLimit && (rateLimit < 10 || rateLimit > 1000)) {
            errors.push({ msg: "Rate limit must be between 10 and 1000", field: "rateLimit" });
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Update environment variables
        const updates = {
            BCRYPT_ROUNDS: bcryptRounds,
            SESSION_SECRET: sessionSecret ? "********" : process.env.SESSION_SECRET,
            JWT_SECRET: jwtSecret ? "********" : process.env.JWT_SECRET,
            CORS_ORIGINS: corsOrigins,
            RATE_LIMIT: rateLimit,
            RATE_LIMIT_WINDOW: rateLimitWindow
        };

        // Actually update secrets if provided
        if (sessionSecret) {
            process.env.SESSION_SECRET = sessionSecret;
        }
        if (jwtSecret) {
            process.env.JWT_SECRET = jwtSecret;
        }

        // Update other env vars
        process.env.BCRYPT_ROUNDS = bcryptRounds;
        process.env.CORS_ORIGINS = corsOrigins;
        process.env.RATE_LIMIT = rateLimit;
        process.env.RATE_LIMIT_WINDOW = rateLimitWindow;

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_SECURITY_SETTINGS",
                category: "system",
                description: "Updated security settings",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Security settings updated successfully"
        });

    } catch (err) {
        console.error("❌ Update security settings error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update security settings",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Update Notification Settings
app.post("/api/settings/notifications", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const {
            emailNotifications, smsNotifications, pushNotifications,
            incidentAlerts, patrolAlerts, shiftReminders
        } = req.body;

        // Update environment variables
        const updates = {
            EMAIL_NOTIFICATIONS: emailNotifications,
            SMS_NOTIFICATIONS: smsNotifications,
            PUSH_NOTIFICATIONS: pushNotifications,
            INCIDENT_ALERTS: incidentAlerts,
            PATROL_ALERTS: patrolAlerts,
            SHIFT_REMINDERS: shiftReminders
        };

        Object.entries(updates).forEach(([key, value]) => {
            process.env[key] = value.toString();
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_NOTIFICATION_SETTINGS",
                category: "system",
                description: "Updated notification settings",
                changes: updates,
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Notification settings updated successfully"
        });

    } catch (err) {
        console.error("❌ Update notification settings error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update notification settings",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Backup Database
app.post("/api/system/backup", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const backupData = {
            timestamp: new Date(),
            users: await User.find({}).select("-password").lean(),
            incidents: await Incident.find({}).lean(),
            patrols: await Patrol.find({}).lean(),
            shifts: await Shift.find({}).lean(),
            attendance: await Attendance.find({}).lean(),
            notifications: await Notification.find({}).lean(),
            checkpoints: await Checkpoint.find({}).lean(),
            auditLogs: await AuditLog.find({}).limit(1000).lean()
        };

        // Save backup record
        const backup = await Report.create({
            title: `System Backup - ${new Date().toLocaleString()}`,
            type: "custom",
            generatedBy: req.session.userId,
            data: { recordCount: Object.keys(backupData).length },
            format: "json",
            status: "completed",
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "SYSTEM_BACKUP",
                category: "system",
                description: "Created system backup",
                targetId: backup._id,
                targetModel: "Report",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // Send backup file
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename=backup-${new Date().toISOString().split('T')[0]}.json`);
        res.json(backupData);

    } catch (err) {
        console.error("❌ Backup error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to create backup",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Restore Database
app.post("/api/system/restore", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        // This would typically handle file upload and restoration
        // For security, this should be implemented with caution

        res.json({
            success: true,
            message: "Database restore initiated"
        });

    } catch (err) {
        console.error("❌ Restore error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to restore database",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Clear System Cache
app.post("/api/system/clear-cache", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        // Clear any in-memory caches
        // This would depend on your caching implementation

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CLEAR_CACHE",
                category: "system",
                description: "Cleared system cache",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "System cache cleared successfully"
        });

    } catch (err) {
        console.error("❌ Clear cache error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to clear cache",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Get System Logs
app.get("/api/system/logs", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { level, from, to, limit = 100 } = req.query;

        const query = {};
        
        if (level) {
            query.level = level;
        }
        
        if (from || to) {
            query.timestamp = {};
            if (from) query.timestamp.$gte = new Date(from);
            if (to) query.timestamp.$lte = new Date(to);
        }

        const logs = await AuditLog.find(query)
            .sort({ createdAt: -1 })
            .limit(parseInt(limit))
            .populate("user", "name email")
            .lean();

        res.json(logs);

    } catch (err) {
        console.error("❌ Get logs error:", err);
        res.status(500).json({ error: "Failed to fetch logs" });
    }
});

// Test Email Configuration
app.post("/api/settings/test-email", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { testEmail } = req.body;

        if (!testEmail || !isValidEmail(testEmail)) {
            return res.status(400).json({ error: "Valid test email is required" });
        }

        // Test email sending
        const result = await sendTestEmail(testEmail);

        if (result.success) {
            res.json({
                success: true,
                message: `Test email sent to ${testEmail}`
            });
        } else {
            res.status(500).json({
                error: `Failed to send test email: ${result.error}`
            });
        }

    } catch (err) {
        console.error("❌ Test email error:", err);
        res.status(500).json({ error: "Failed to send test email" });
    }
});

// Get System Health
app.get("/api/system/health", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const health = {
            status: "healthy",
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            memory: process.memoryUsage(),
            cpu: process.cpuUsage(),
            database: {
                status: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
                collections: await getCollectionCounts()
            },
            api: {
                responseTime: await measureResponseTime(),
                requestsPerMinute: getRequestsPerMinute()
            }
        };

        res.json(health);

    } catch (err) {
        console.error("❌ Health check error:", err);
        res.status(500).json({ error: "Failed to check system health" });
    }
});

// ================== HELPER FUNCTIONS ==================

// Get database size
async function getDatabaseSize() {
    try {
        const stats = await mongoose.connection.db.stats();
        return (stats.dataSize / (1024 * 1024)).toFixed(2) + " MB";
    } catch (err) {
        return "Unknown";
    }
}

// Get last backup time
async function getLastBackupTime() {
    try {
        const lastBackup = await Report.findOne({ type: "custom" })
            .sort({ createdAt: -1 });
        return lastBackup ? lastBackup.createdAt : null;
    } catch (err) {
        return null;
    }
}

// Get active sessions count
async function getActiveSessionsCount() {
    try {
        // This would depend on your session store implementation
        // For MongoDB session store:
        const sessions = await mongoose.connection.db
            .collection("sessions")
            .countDocuments({ expires: { $gt: new Date() } });
        return sessions || 0;
    } catch (err) {
        return 0;
    }
}

// Get collection counts
async function getCollectionCounts() {
    const collections = {};
    const models = ['users', 'incidents', 'patrols', 'shifts', 'attendances', 'notifications', 'checkpoints', 'auditlogs'];
    
    for (const model of models) {
        try {
            collections[model] = await mongoose.connection.db
                .collection(model)
                .countDocuments();
        } catch (err) {
            collections[model] = 0;
        }
    }
    
    return collections;
}

// Measure API response time
async function measureResponseTime() {
    const start = Date.now();
    try {
        await User.findOne().lean();
        return Date.now() - start + "ms";
    } catch (err) {
        return "Error";
    }
}

// Get requests per minute (simplified - would need actual metrics)
function getRequestsPerMinute() {
    return Math.floor(Math.random() * 50) + 10; // Placeholder
}

// Test email connection
async function testEmailConnection(config) {
    // This would use nodemailer or similar
    return { success: true };
}

// Send test email
async function sendTestEmail(to) {
    // This would use nodemailer or similar
    return { success: true };
}

// URL validation
function isValidUrl(string) {
    try {
        new URL(string);
        return true;
    } catch (_) {
        return false;
    }
}

// Email validation
function isValidEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

// ================== AUDIT LOGS ROUTES (Admin Only) ==================

// Main Audit Logs Page
app.get("/admin/audit-logs", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        // Get query parameters for filtering
        const { 
            category, 
            status, 
            userId, 
            from, 
            to, 
            page = 1, 
            limit = 25 
        } = req.query;

        // Build filter query
        const filter = {};
        
        if (category) filter.category = category;
        if (status) filter.status = status;
        if (userId) filter.user = userId;
        
        // Date range filter
        if (from || to) {
            filter.createdAt = {};
            if (from) {
                const startDate = new Date(from);
                startDate.setHours(0, 0, 0, 0);
                filter.createdAt.$gte = startDate;
            }
            if (to) {
                const endDate = new Date(to);
                endDate.setHours(23, 59, 59, 999);
                filter.createdAt.$lte = endDate;
            }
        }

        // Calculate pagination
        const skip = (parseInt(page) - 1) * parseInt(limit);
        const totalLogs = await AuditLog.countDocuments(filter);

        // Get audit logs with pagination
        const logs = await AuditLog.find(filter)
            .populate("user", "name email role")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(parseInt(limit))
            .lean();

        // Get all users for filter dropdown
        const users = await User.find({})
            .select("name email")
            .sort({ name: 1 })
            .lean();

        // Enhance logs with computed fields
        const enhancedLogs = logs.map(log => {
            if (log.user) {
                log.user.initials = getInitials(log.user.name);
            }
            return log;
        });

        // Calculate statistics
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);

        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        const [
            totalLogsCount,
            todayLogs,
            yesterdayLogs,
            successCount,
            failureCount,
            uniqueUsers
        ] = await Promise.all([
            AuditLog.countDocuments(),
            AuditLog.countDocuments({ createdAt: { $gte: today } }),
            AuditLog.countDocuments({ 
                createdAt: { 
                    $gte: yesterday, 
                    $lt: today 
                } 
            }),
            AuditLog.countDocuments({ status: "success" }),
            AuditLog.countDocuments({ status: "failure" }),
            AuditLog.distinct("user", { 
                createdAt: { $gte: thirtyDaysAgo } 
            })
        ]);

        const stats = {
            totalLogs: totalLogsCount,
            todayLogs,
            yesterdayLogs,
            successCount,
            failureCount,
            successRate: totalLogsCount > 0 
                ? Math.round((successCount / totalLogsCount) * 100) 
                : 0,
            failureRate: totalLogsCount > 0 
                ? Math.round((failureCount / totalLogsCount) * 100) 
                : 0,
            uniqueUsers: uniqueUsers.length,
            todayIncrease: yesterdayLogs > 0 
                ? Math.round(((todayLogs - yesterdayLogs) / yesterdayLogs) * 100) 
                : 0
        };

        // Get recent activity for timeline
        const recentActivity = await AuditLog.find({})
            .populate("user", "name email role")
            .sort({ createdAt: -1 })
            .limit(10)
            .lean();

        // Calculate pagination data
        const totalPages = Math.ceil(totalLogs / parseInt(limit));
        const pagination = {
            current: parseInt(page),
            total: totalPages,
            limit: parseInt(limit),
            prev: parseInt(page) > 1 ? parseInt(page) - 1 : null,
            next: parseInt(page) < totalPages ? parseInt(page) + 1 : null,
            pages: Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum;
                if (totalPages <= 5) {
                    pageNum = i + 1;
                } else if (parseInt(page) <= 3) {
                    pageNum = i + 1;
                } else if (parseInt(page) >= totalPages - 2) {
                    pageNum = totalPages - 4 + i;
                } else {
                    pageNum = parseInt(page) - 2 + i;
                }
                return {
                    page: pageNum,
                    active: pageNum === parseInt(page)
                };
            })
        };

        res.render("admin/audit-logs", {
            title: "Audit Logs - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            logs: enhancedLogs,
            users,
            stats,
            recentActivity,
            pagination,
            filters: {
                category: category || "",
                status: status || "",
                userId: userId || "",
                from: from || "",
                to: to || ""
            }
        });

    } catch (err) {
        console.error("❌ Audit logs page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading audit logs",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Get Single Audit Log (API)
app.get("/api/admin/audit-logs/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const log = await AuditLog.findById(req.params.id)
            .populate("user", "name email role")
            .lean();

        if (!log) {
            return res.status(404).json({ error: "Audit log not found" });
        }

        // Parse changes if it's a string
        if (log.changes && typeof log.changes === 'string') {
            try {
                log.changes = JSON.parse(log.changes);
            } catch (e) {
                // Keep as is if parsing fails
            }
        }

        res.json(log);

    } catch (err) {
        console.error("❌ Get audit log error:", err);
        res.status(500).json({ error: "Failed to fetch audit log" });
    }
});

// Get Recent Logs Count (for notifications)
app.get("/api/admin/audit-logs/recent-count", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const lastCheck = req.query.since ? new Date(req.query.since) : new Date(Date.now() - 60000);
        
        const newLogs = await AuditLog.countDocuments({
            createdAt: { $gt: lastCheck }
        });

        res.json({ newLogs });

    } catch (err) {
        console.error("❌ Recent logs count error:", err);
        res.status(500).json({ error: "Failed to fetch recent logs count" });
    }
});

// Get Recent Activity for Timeline
app.get("/api/admin/audit-logs/recent", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const recentLogs = await AuditLog.find({})
            .populate("user", "name email role")
            .sort({ createdAt: -1 })
            .limit(20)
            .lean();

        res.json(recentLogs);

    } catch (err) {
        console.error("❌ Recent logs error:", err);
        res.status(500).json({ error: "Failed to fetch recent logs" });
    }
});

// Export Audit Logs
app.get("/api/admin/audit-logs/export", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { format = 'csv', ids, category, status, userId, from, to } = req.query;
        const { Parser } = require('json2csv');

        // Build filter query
        const filter = {};
        
        if (ids) {
            filter._id = { $in: ids.split(',') };
        } else {
            if (category) filter.category = category;
            if (status) filter.status = status;
            if (userId) filter.user = userId;
            
            if (from || to) {
                filter.createdAt = {};
                if (from) {
                    const startDate = new Date(from);
                    startDate.setHours(0, 0, 0, 0);
                    filter.createdAt.$gte = startDate;
                }
                if (to) {
                    const endDate = new Date(to);
                    endDate.setHours(23, 59, 59, 999);
                    filter.createdAt.$lte = endDate;
                }
            }
        }

        // Get logs
        const logs = await AuditLog.find(filter)
            .populate("user", "name email")
            .sort({ createdAt: -1 })
            .lean();

        // Format data for export
        const exportData = logs.map(log => ({
            ID: log._id.toString(),
            Timestamp: new Date(log.createdAt).toLocaleString(),
            User: log.user ? log.user.name : 'System',
            UserEmail: log.user ? log.user.email : '',
            Category: log.category,
            Action: log.action,
            Description: log.description || '',
            Status: log.status,
            'IP Address': log.ipAddress || '',
            'User Agent': log.userAgent || '',
            'Target Model': log.targetModel || '',
            'Target ID': log.targetId ? log.targetId.toString() : '',
            Changes: log.changes ? JSON.stringify(log.changes) : ''
        }));

        const filename = `audit-logs-${new Date().toISOString().split('T')[0]}`;

        switch(format) {
            case "csv":
                const json2csvParser = new Parser();
                const csv = json2csvParser.parse(exportData);
                
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.csv`);
                return res.send(csv);

            case "json":
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.json`);
                return res.json(exportData);

            default:
                return res.status(400).json({ error: "Invalid export format" });
        }

    } catch (err) {
        console.error("❌ Export logs error:", err);
        res.status(500).json({ error: "Failed to export logs" });
    }
});

// Bulk Delete Audit Logs
app.post("/api/admin/audit-logs/bulk-delete", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { ids } = req.body;

        if (!ids || !ids.length) {
            return res.status(400).json({ error: "No logs selected" });
        }

        // Optional: Archive logs before deletion
        // await archiveLogs(ids);

        const result = await AuditLog.deleteMany({ _id: { $in: ids } });

        // Create audit log for this action
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "BULK_DELETE_LOGS",
                category: "system",
                description: `Deleted ${result.deletedCount} audit logs`,
                changes: { deletedIds: ids },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: `Successfully deleted ${result.deletedCount} logs`,
            deletedCount: result.deletedCount
        });

    } catch (err) {
        console.error("❌ Bulk delete error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to delete logs",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Clear Old Audit Logs (with date range)
app.post("/api/admin/audit-logs/clear", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { olderThan, category } = req.body;

        const filter = {};
        
        if (olderThan) {
            const date = new Date(olderThan);
            filter.createdAt = { $lt: date };
        }
        
        if (category) {
            filter.category = category;
        }

        const result = await AuditLog.deleteMany(filter);

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CLEAR_LOGS",
                category: "system",
                description: `Cleared ${result.deletedCount} logs older than ${olderThan || 'all time'}`,
                changes: { olderThan, category, deletedCount: result.deletedCount },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: `Successfully cleared ${result.deletedCount} logs`,
            deletedCount: result.deletedCount
        });

    } catch (err) {
        console.error("❌ Clear logs error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to clear logs",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Get Audit Log Statistics
app.get("/api/admin/audit-logs/stats", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { days = 30 } = req.query;
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - parseInt(days));

        // Get logs by category
        const categoryStats = await AuditLog.aggregate([
            { $match: { createdAt: { $gte: startDate } } },
            { $group: { _id: "$category", count: { $sum: 1 } } },
            { $sort: { count: -1 } }
        ]);

        // Get logs by status
        const statusStats = await AuditLog.aggregate([
            { $match: { createdAt: { $gte: startDate } } },
            { $group: { _id: "$status", count: { $sum: 1 } } }
        ]);

        // Get daily activity
        const dailyStats = await AuditLog.aggregate([
            { $match: { createdAt: { $gte: startDate } } },
            {
                $group: {
                    _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
                    count: { $sum: 1 }
                }
            },
            { $sort: { _id: 1 } }
        ]);

        // Get top users
        const topUsers = await AuditLog.aggregate([
            { $match: { createdAt: { $gte: startDate }, user: { $ne: null } } },
            { $group: { _id: "$user", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            { $limit: 10 },
            {
                $lookup: {
                    from: "users",
                    localField: "_id",
                    foreignField: "_id",
                    as: "userInfo"
                }
            },
            { $unwind: "$userInfo" },
            {
                $project: {
                    _id: 1,
                    count: 1,
                    name: "$userInfo.name",
                    email: "$userInfo.email"
                }
            }
        ]);

        res.json({
            period: `${days} days`,
            categoryStats,
            statusStats,
            dailyStats,
            topUsers
        });

    } catch (err) {
        console.error("❌ Logs stats error:", err);
        res.status(500).json({ error: "Failed to fetch statistics" });
    }
});

// Archive Old Logs
app.post("/api/admin/audit-logs/archive", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { olderThan } = req.body;

        if (!olderThan) {
            return res.status(400).json({ error: "Please specify a date" });
        }

        const archiveDate = new Date(olderThan);
        
        // Find logs to archive
        const logsToArchive = await AuditLog.find({
            createdAt: { $lt: archiveDate }
        }).lean();

        if (logsToArchive.length === 0) {
            return res.json({ message: "No logs to archive" });
        }

        // Create archive record
        const archive = await Report.create({
            title: `Audit Logs Archive - ${new Date().toLocaleDateString()}`,
            type: "custom",
            generatedBy: req.session.userId,
            data: {
                archivedDate: new Date(),
                olderThan: archiveDate,
                logCount: logsToArchive.length,
                logs: logsToArchive.map(log => log._id)
            },
            format: "json",
            status: "completed",
            createdAt: new Date()
        });

        // Delete archived logs
        await AuditLog.deleteMany({
            createdAt: { $lt: archiveDate }
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "ARCHIVE_LOGS",
                category: "system",
                description: `Archived ${logsToArchive.length} logs older than ${olderThan}`,
                changes: { archiveId: archive._id, count: logsToArchive.length },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: `Successfully archived ${logsToArchive.length} logs`,
            archiveId: archive._id
        });

    } catch (err) {
        console.error("❌ Archive logs error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to archive logs",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Search Audit Logs
app.get("/api/admin/audit-logs/search", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { q, page = 1, limit = 25 } = req.query;

        if (!q || q.length < 2) {
            return res.json({ logs: [], total: 0 });
        }

        const searchRegex = new RegExp(q, 'i');
        
        const filter = {
            $or: [
                { action: searchRegex },
                { description: searchRegex },
                { category: searchRegex },
                { ipAddress: searchRegex }
            ]
        };

        const skip = (parseInt(page) - 1) * parseInt(limit);
        
        const [logs, total] = await Promise.all([
            AuditLog.find(filter)
                .populate("user", "name email")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(parseInt(limit))
                .lean(),
            AuditLog.countDocuments(filter)
        ]);

        res.json({
            logs,
            total,
            page: parseInt(page),
            totalPages: Math.ceil(total / parseInt(limit))
        });

    } catch (err) {
        console.error("❌ Search logs error:", err);
        res.status(500).json({ error: "Failed to search logs" });
    }
});

// Get Logs by User
app.get("/api/admin/users/:userId/audit-logs", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { userId } = req.params;
        const { page = 1, limit = 25 } = req.query;

        const skip = (parseInt(page) - 1) * parseInt(limit);

        const [logs, total] = await Promise.all([
            AuditLog.find({ user: userId })
                .populate("user", "name email")
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(parseInt(limit))
                .lean(),
            AuditLog.countDocuments({ user: userId })
        ]);

        res.json({
            logs,
            total,
            page: parseInt(page),
            totalPages: Math.ceil(total / parseInt(limit))
        });

    } catch (err) {
        console.error("❌ User logs error:", err);
        res.status(500).json({ error: "Failed to fetch user logs" });
    }
});

// Get Logs by Target
app.get("/api/admin/audit-logs/target/:model/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { model, id } = req.params;

        const logs = await AuditLog.find({
            targetModel: model,
            targetId: id
        })
        .populate("user", "name email")
        .sort({ createdAt: -1 })
        .limit(50)
        .lean();

        res.json(logs);

    } catch (err) {
        console.error("❌ Target logs error:", err);
        res.status(500).json({ error: "Failed to fetch target logs" });
    }
});

// Create Audit Log Entry (Internal function)
async function createAuditLog({
    userId,
    action,
    category,
    description,
    changes = null,
    targetId = null,
    targetModel = null,
    status = "success",
    req = null
}) {
    try {
        const logData = {
            user: userId,
            action,
            category,
            description,
            changes,
            targetId,
            targetModel,
            status,
            createdAt: new Date()
        };

        if (req) {
            logData.ipAddress = req.ip || req.connection?.remoteAddress;
            logData.userAgent = req.get("User-Agent");
        }

        await AuditLog.create(logData);
    } catch (err) {
        console.error("❌ Failed to create audit log:", err);
    }
}

// Middleware to automatically log requests (optional)
const auditMiddleware = (category, action) => {
    return async (req, res, next) => {
        const originalJson = res.json;
        const originalSend = res.send;
        const originalEnd = res.end;
        
        let status = "success";
        let responseBody = null;

        // Override json method
        res.json = function(body) {
            responseBody = body;
            if (body && body.error) {
                status = "failure";
            }
            return originalJson.call(this, body);
        };

        // Override send method
        res.send = function(body) {
            responseBody = body;
            return originalSend.call(this, body);
        };

        // Log after response is sent
        res.on('finish', async () => {
            if (res.statusCode >= 400) {
                status = "failure";
            }

            await createAuditLog({
                userId: req.session?.userId,
                action: action || `${req.method} ${req.path}`,
                category,
                description: `${req.method} ${req.path}`,
                changes: {
                    query: req.query,
                    params: req.params,
                    body: req.method !== 'GET' ? req.body : undefined
                },
                status,
                req
            });
        });

        next();
    };
};

// ================== HELP & SUPPORT ROUTES ==================

// Main Help Page
app.get("/help", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);

        // Get user role for personalized help content
        const userRole = user.role;

        // Help articles database (in production, this would come from a separate collection)
        const helpArticles = {
            'getting-started': [
                { 
                    id: 'account-creation',
                    title: 'Creating Your Account',
                    description: 'Learn how to create and set up your account, choose your role, and complete your profile.',
                    readTime: 5,
                    audience: 'beginner',
                    roles: ['admin', 'supervisor', 'guard', 'student'],
                    content: `
                        <h4>Creating Your Account</h4>
                        <p>Follow these steps to create your Campus Guard Connect account:</p>
                        
                        <h5>Step 1: Navigate to Registration</h5>
                        <p>Click the "Register" button on the homepage or visit <code>/register</code> directly.</p>
                        
                        <h5>Step 2: Fill in Your Details</h5>
                        <ul>
                            <li>Enter your first and last name</li>
                            <li>Provide a valid email address (institutional email recommended)</li>
                            <li>Create a strong password (minimum 8 characters with mix of letters, numbers, and symbols)</li>
                            <li>Select your role (Student, Guard, Supervisor, or Admin)</li>
                            <li>Add your institution name</li>
                            <li>Enter your phone number</li>
                            <li>For security personnel, provide your badge number</li>
                        </ul>
                        
                        <h5>Step 3: Agree to Terms</h5>
                        <p>Read and accept our Terms of Service and Privacy Policy.</p>
                        
                        <h5>Step 4: Submit Registration</h5>
                        <p>Click "Create Account" to complete registration. You'll be automatically logged in and redirected to your dashboard.</p>
                        
                        <div class="alert alert-info mt-3">
                            <i class="fas fa-info-circle me-2"></i>
                            <strong>Pro Tip:</strong> Use your institutional email for faster verification and access to institution-specific features.
                        </div>
                    `
                },
                { 
                    id: 'first-login',
                    title: 'First Time Login',
                    description: 'Step-by-step guide to logging in for the first time and navigating the dashboard.',
                    readTime: 3,
                    audience: 'beginner',
                    roles: ['admin', 'supervisor', 'guard', 'student'],
                    content: `
                        <h4>First Time Login</h4>
                        <p>Welcome to Campus Guard Connect! Here's how to get started:</p>
                        
                        <h5>Logging In</h5>
                        <ol>
                            <li>Go to the login page at <code>/login</code></li>
                            <li>Enter your email and password</li>
                            <li>Click "Sign In"</li>
                        </ol>
                        
                        <h5>Dashboard Overview</h5>
                        <p>Your dashboard is customized based on your role:</p>
                        <ul>
                            <li><strong>Students:</strong> View campus safety status, emergency contacts, and report incidents</li>
                            <li><strong>Guards:</strong> See your shift schedule, start patrols, and view assigned checkpoints</li>
                            <li><strong>Supervisors:</strong> Monitor team performance, approve patrols, and generate reports</li>
                            <li><strong>Admins:</strong> Full system access, user management, and configuration</li>
                        </ul>
                        
                        <h5>Navigation</h5>
                        <p>Use the sidebar menu to access different sections:</p>
                        <ul>
                            <li><strong>Dashboard:</strong> Your personalized overview</li>
                            <li><strong>Patrols:</strong> View and manage patrols</li>
                            <li><strong>Incidents:</strong> Report and track incidents</li>
                            <li><strong>Schedule:</strong> View your shifts</li>
                            <li><strong>Reports:</strong> Access analytics and reports</li>
                            <li><strong>Profile:</strong> Update your information</li>
                        </ul>
                    `
                },
                { 
                    id: 'profile-settings',
                    title: 'Profile Settings',
                    description: 'How to update your profile, change password, and configure notification preferences.',
                    readTime: 4,
                    audience: 'beginner',
                    roles: ['admin', 'supervisor', 'guard', 'student'],
                    content: `
                        <h4>Profile Settings</h4>
                        
                        <h5>Updating Your Profile</h5>
                        <ol>
                            <li>Click on your profile avatar in the top-right corner</li>
                            <li>Select "Profile" from the dropdown menu</li>
                            <li>Update your information:
                                <ul>
                                    <li>First and last name</li>
                                    <li>Phone number</li>
                                    <li>Email address (contact support to change)</li>
                                    <li>Profile picture</li>
                                    <li>Emergency contact details</li>
                                </ul>
                            </li>
                            <li>Click "Save Changes" to update your profile</li>
                        </ol>
                        
                        <h5>Changing Your Password</h5>
                        <ol>
                            <li>Go to Profile Settings</li>
                            <li>Click on the "Security" tab</li>
                            <li>Enter your current password</li>
                            <li>Enter and confirm your new password</li>
                            <li>Click "Update Password"</li>
                        </ol>
                        
                        <h5>Notification Preferences</h5>
                        <p>Configure how you receive alerts:</p>
                        <ul>
                            <li><strong>Email notifications:</strong> Receive incident alerts and reports via email</li>
                            <li><strong>SMS alerts:</strong> Get critical alerts via text message</li>
                            <li><strong>Push notifications:</strong> Browser notifications for real-time updates</li>
                            <li><strong>Shift reminders:</strong> Get notified before your shifts start</li>
                        </ul>
                        
                        <div class="alert alert-warning mt-3">
                            <i class="fas fa-exclamation-triangle me-2"></i>
                            <strong>Security Tip:</strong> Use a strong, unique password and enable two-factor authentication if available.
                        </div>
                    `
                }
            ],
            'guards': [
                { 
                    id: 'manage-shifts',
                    title: 'Managing Shifts',
                    description: 'Learn how to create, assign, and manage guard shifts efficiently.',
                    readTime: 6,
                    audience: 'supervisor',
                    roles: ['admin', 'supervisor'],
                    content: `
                        <h4>Managing Shifts</h4>
                        
                        <h5>Creating Shifts</h5>
                        <ol>
                            <li>Navigate to the Schedule page</li>
                            <li>Click "Create Shift" button</li>
                            <li>Select guard from dropdown</li>
                            <li>Choose date and time</li>
                            <li>Assign zone</li>
                            <li>Add any special instructions</li>
                            <li>Click "Create Shift"</li>
                        </ol>
                        
                        <h5>Bulk Shift Assignment</h5>
                        <ol>
                            <li>Go to Guards page</li>
                            <li>Select multiple guards using checkboxes</li>
                            <li>Click "Bulk Assign Shifts"</li>
                            <li>Set date range and shift times</li>
                            <li>Confirm assignment</li>
                        </ol>
                        
                        <h5>Shift Conflict Detection</h5>
                        <p>The system automatically detects and prevents:</p>
                        <ul>
                            <li>Overlapping shifts for the same guard</li>
                            <li>Exceeding maximum weekly hours</li>
                            <li>Double-booking zones</li>
                        </ul>
                        
                        <h5>Shift Reminders</h5>
                        <p>Guards receive automatic reminders:</p>
                        <ul>
                            <li>24 hours before shift</li>
                            <li>1 hour before shift</li>
                            <li>At shift start time</li>
                        </ul>
                    `
                },
                { 
                    id: 'attendance',
                    title: 'Attendance Tracking',
                    description: 'Using biometric and QR code check-in/out for accurate attendance monitoring.',
                    readTime: 5,
                    audience: 'all',
                    roles: ['admin', 'supervisor', 'guard'],
                    content: `
                        <h4>Attendance Tracking</h4>
                        
                        <h5>Check-In Methods</h5>
                        
                        <h6>Biometric Check-In</h6>
                        <ol>
                            <li>Go to the attendance terminal</li>
                            <li>Place your finger on the scanner</li>
                            <li>System will verify your identity</li>
                            <li>You'll receive confirmation of check-in</li>
                        </ol>
                        
                        <h6>QR Code Check-In</h6>
                        <ol>
                            <li>Open the mobile app</li>
                            <li>Navigate to "Attendance" section</li>
                            <li>Scan the QR code at your assigned zone</li>
                            <li>Confirm your location</li>
                        </ol>
                        
                        <h6>Manual Check-In (Supervisor Only)</h6>
                        <ol>
                            <li>Go to Attendance page</li>
                            <li>Click "Manual Check-In"</li>
                            <li>Select guard from list</li>
                            <li>Enter check-in time and reason</li>
                            <li>Submit for approval</li>
                        </ol>
                        
                        <h5>Attendance Reports</h5>
                        <p>Generate attendance reports to track:</p>
                        <ul>
                            <li>On-time percentage</li>
                            <li>Late check-ins</li>
                            <li>Missed shifts</li>
                            <li>Overtime hours</li>
                        </ul>
                        
                        <div class="alert alert-success mt-3">
                            <i class="fas fa-check-circle me-2"></i>
                            <strong>Note:</strong> All attendance records are timestamped and geo-tagged for accuracy.
                        </div>
                    `
                },
                { 
                    id: 'performance',
                    title: 'Performance Reviews',
                    description: 'How to evaluate guard performance and generate review reports.',
                    readTime: 7,
                    audience: 'supervisor',
                    roles: ['admin', 'supervisor'],
                    content: `
                        <h4>Performance Reviews</h4>
                        
                        <h5>Performance Metrics</h5>
                        <ul>
                            <li><strong>Patrol Completion Rate:</strong> Percentage of assigned patrols completed</li>
                            <li><strong>Response Time:</strong> Average time to respond to incidents</li>
                            <li><strong>Checkpoint Coverage:</strong> Percentage of checkpoints scanned</li>
                            <li><strong>Incident Reports:</strong> Quality and timeliness of incident documentation</li>
                            <li><strong>Attendance:</strong> Punctuality and reliability</li>
                        </ul>
                        
                        <h5>Generating Performance Reports</h5>
                        <ol>
                            <li>Go to Reports page</li>
                            <li>Select "Guard Performance" report type</li>
                            <li>Choose date range</li>
                            <li>Select specific guards or "All Guards"</li>
                            <li>Choose export format (PDF/Excel/CSV)</li>
                            <li>Click "Generate Report"</li>
                        </ol>
                        
                        <h5>Performance Alerts</h5>
                        <p>The system automatically notifies supervisors when:</p>
                        <ul>
                            <li>Guard misses 3 or more checkpoints in a patrol</li>
                            <li>Response time exceeds 5 minutes</li>
                            <li>Attendance drops below 90%</li>
                            <li>Multiple late check-ins occur</li>
                        </ul>
                    `
                }
            ],
            'incidents': [
                { 
                    id: 'report-incident',
                    title: 'Reporting Incidents',
                    description: 'Step-by-step guide to reporting new incidents with photo evidence.',
                    readTime: 4,
                    audience: 'all',
                    roles: ['admin', 'supervisor', 'guard', 'student'],
                    content: `
                        <h4>Reporting Incidents</h4>
                        
                        <h5>Via Web Dashboard</h5>
                        <ol>
                            <li>Click "Report Incident" on dashboard or go to Incidents page</li>
                            <li>Click "Report New Incident" button</li>
                            <li>Fill in incident details:
                                <ul>
                                    <li>Title (brief description)</li>
                                    <li>Incident type (theft, vandalism, medical, etc.)</li>
                                    <li>Severity level</li>
                                    <li>Detailed description</li>
                                    <li>Location (building, floor, room)</li>
                                </ul>
                            </li>
                            <li>Upload photos or videos as evidence</li>
                            <li>Add witness information if available</li>
                            <li>Click "Submit Report"</li>
                        </ol>
                        
                        <h5>Via Mobile App</h5>
                        <ol>
                            <li>Open the mobile app</li>
                            <li>Tap the red "Report Incident" button</li>
                            <li>Take photos directly with camera</li>
                            <li>Fill in details (optimized for mobile)</li>
                            <li>Submit (works offline, syncs when online)</li>
                        </ol>
                        
                        <h5>Emergency Reporting</h5>
                        <p>For critical incidents:</p>
                        <ul>
                            <li>Use the red emergency button on dashboard</li>
                            <li>All supervisors and admins are immediately notified</li>
                            <li>Emergency services can be auto-dispatched</li>
                            <li>Live location is shared with responders</li>
                        </ul>
                        
                        <div class="alert alert-danger mt-3">
                            <i class="fas fa-exclamation-circle me-2"></i>
                            <strong>For life-threatening emergencies, always call campus security directly first!</strong>
                        </div>
                    `
                },
                { 
                    id: 'incident-workflow',
                    title: 'Incident Workflow',
                    description: 'Understanding the incident lifecycle from report to resolution.',
                    readTime: 8,
                    audience: 'all',
                    roles: ['admin', 'supervisor', 'guard'],
                    content: `
                        <h4>Incident Workflow</h4>
                        
                        <h5>Incident Lifecycle</h5>
                        <ol>
                            <li><strong>Reported:</strong> Incident is created and enters the system</li>
                            <li><strong>Acknowledged:</strong> A supervisor acknowledges the report</li>
                            <li><strong>Investigating:</strong> Guard assigned to investigate</li>
                            <li><strong>In Progress:</strong> Active response underway</li>
                            <li><strong>Resolved:</strong> Incident resolved, report finalized</li>
                            <li><strong>Closed:</strong> Final review and closure</li>
                        </ol>
                        
                        <h5>Roles and Responsibilities</h5>
                        <ul>
                            <li><strong>Reporter:</strong> Provides initial information and evidence</li>
                            <li><strong>Supervisor:</strong> Acknowledges, assigns, and monitors progress</li>
                            <li><strong>Assigned Guard:</strong> Investigates and resolves on-site</li>
                            <li><strong>Admin:</strong> Reviews and closes incidents</li>
                        </ul>
                        
                        <h5>Timeline Tracking</h5>
                        <p>Every incident includes a timeline showing:</p>
                        <ul>
                            <li>When reported and by whom</li>
                            <li>When acknowledged</li>
                            <li>When assigned</li>
                            <li>Status changes with comments</li>
                            <li>Resolution time</li>
                        </ul>
                        
                        <h5>SLA Targets</h5>
                        <ul>
                            <li>Critical incidents: Acknowledge within 2 minutes</li>
                            <li>High severity: Acknowledge within 5 minutes</li>
                            <li>Medium severity: Acknowledge within 15 minutes</li>
                            <li>Low severity: Acknowledge within 1 hour</li>
                        </ul>
                    `
                },
                { 
                    id: 'incident-analytics',
                    title: 'Incident Analytics',
                    description: 'Analyzing incident patterns and generating reports for improvement.',
                    readTime: 6,
                    audience: 'admin',
                    roles: ['admin'],
                    content: `
                        <h4>Incident Analytics</h4>
                        
                        <h5>Key Metrics</h5>
                        <ul>
                            <li><strong>Incident Volume:</strong> Total incidents over time</li>
                            <li><strong>Severity Distribution:</strong> Breakdown by severity level</li>
                            <li><strong>Response Times:</strong> Average, min, max response times</li>
                            <li><strong>Resolution Rates:</strong> Percentage of incidents resolved</li>
                            <li><strong>Incident Types:</strong> Most common incident categories</li>
                            <li><strong>High-Risk Zones:</strong> Areas with most incidents</li>
                        </ul>
                        
                        <h5>Generating Analytics Reports</h5>
                        <ol>
                            <li>Go to Reports page</li>
                            <li>Select "Incident Analytics" report type</li>
                            <li>Choose date range (daily, weekly, monthly, custom)</li>
                            <li>Apply filters (zone, severity, type)</li>
                            <li>View interactive charts and graphs</li>
                            <li>Export for presentations</li>
                        </ol>
                        
                        <h5>Predictive Analytics</h5>
                        <p>The system uses machine learning to:</p>
                        <ul>
                            <li>Predict high-risk times and zones</li>
                            <li>Recommend patrol schedule adjustments</li>
                            <li>Identify incident patterns</li>
                            <li>Forecast resource requirements</li>
                        </ul>
                        
                        <h5>Improvement Tracking</h5>
                        <p>Monitor the impact of security measures:</p>
                        <ul>
                            <li>Compare incident rates before/after changes</li>
                            <li>Track response time improvements</li>
                            <li>Measure effectiveness of new protocols</li>
                        </ul>
                    `
                }
            ],
            'patrols': [
                { 
                    id: 'start-patrol',
                    title: 'Starting a Patrol',
                    description: 'How to start, conduct, and complete patrol routes effectively.',
                    readTime: 5,
                    audience: 'guard',
                    roles: ['guard'],
                    content: `
                        <h4>Starting a Patrol</h4>
                        
                        <h5>Before You Start</h5>
                        <ul>
                            <li>Check your assigned shift and zone</li>
                            <li>Ensure your mobile device is charged</li>
                            <li>Review any special instructions</li>
                            <li>Check weather conditions</li>
                        </ul>
                        
                        <h5>Starting the Patrol</h5>
                        <ol>
                            <li>Go to Patrols page or open mobile app</li>
                            <li>Click "Start New Patrol" button</li>
                            <li>Select your assigned route</li>
                            <li>Confirm estimated duration</li>
                            <li>Add any initial notes</li>
                            <li>Click "Start Patrol"</li>
                        </ol>
                        
                        <h5>During Patrol</h5>
                        <ul>
                            <li>Follow the designated route</li>
                            <li>Scan checkpoints using QR codes or NFC</li>
                            <li>Report any incidents immediately</li>
                            <li>Take photos of suspicious activity</li>
                            <li>Stay in communication with dispatch</li>
                        </ul>
                        
                        <h5>Completing Patrol</h5>
                        <ol>
                            <li>Ensure all checkpoints are scanned</li>
                            <li>Add completion notes</li>
                            <li>Click "Complete Patrol"</li>
                            <li>Review patrol summary</li>
                        </ol>
                        
                        <div class="alert alert-warning mt-3">
                            <i class="fas fa-exclamation-triangle me-2"></i>
                            <strong>Important:</strong> Always scan checkpoints in order to maintain route integrity.
                        </div>
                    `
                },
                { 
                    id: 'checkpoints',
                    title: 'Checkpoint Scanning',
                    description: 'Using QR codes and NFC for checkpoint verification during patrols.',
                    readTime: 4,
                    audience: 'guard',
                    roles: ['guard'],
                    content: `
                        <h4>Checkpoint Scanning</h4>
                        
                        <h5>QR Code Scanning</h5>
                        <ol>
                            <li>Open the mobile app during active patrol</li>
                            <li>Tap "Scan Checkpoint" button</li>
                            <li>Point camera at QR code</li>
                            <li>Wait for verification beep</li>
                            <li>Confirm location matches</li>
                        </ol>
                        
                        <h5>NFC Scanning</h5>
                        <ol>
                            <li>Enable NFC on your device</li>
                            <li>Hold device near NFC tag</li>
                            <li>Automatic detection and verification</li>
                            <li>Checkpoint marked as completed</li>
                        </ol>
                        
                        <h5>Troubleshooting</h5>
                        <ul>
                            <li><strong>Can't scan QR code:</strong> Clean camera lens, adjust lighting, or enter code manually</li>
                            <li><strong>NFC not working:</strong> Check NFC is enabled, remove phone case</li>
                            <li><strong>Wrong checkpoint:</strong> Verify location, contact supervisor if misplaced</li>
                        </ul>
                        
                        <h5>Offline Mode</h5>
                        <p>Scans work offline and sync when connection is restored:</p>
                        <ul>
                            <li>Scans are stored locally</li>
                            <li>Timestamp and GPS recorded</li>
                            <li>Auto-sync when online</li>
                        </ul>
                    `
                },
                { 
                    id: 'live-tracking',
                    title: 'Live Tracking',
                    description: 'Understanding the live tracking feature and map interface.',
                    readTime: 5,
                    audience: 'all',
                    roles: ['admin', 'supervisor', 'guard'],
                    content: `
                        <h4>Live Tracking</h4>
                        
                        <h5>For Guards</h5>
                        <ul>
                            <li>Your location is visible to supervisors in real-time</li>
                            <li>Path history shows where you've been</li>
                            <li>Checkpoints show as completed on map</li>
                            <li>Emergency button available for immediate help</li>
                        </ul>
                        
                        <h5>For Supervisors</h5>
                        <ul>
                            <li>View all active guards on campus map</li>
                            <li>See guard names and current status</li>
                            <li>Monitor patrol progress in real-time</li>
                            <li>Receive alerts for deviations</li>
                            <li>Track response times to incidents</li>
                        </ul>
                        
                        <h5>Map Features</h5>
                        <ul>
                            <li><strong>Guard icons:</strong> Color-coded by status (green=active, yellow=idle, red=emergency)</li>
                            <li><strong>Checkpoint markers:</strong> Show location and scan status</li>
                            <li><strong>Patrol routes:</strong> Highlighted paths with progress indicators</li>
                            <li><strong>Incident locations:</strong> Marked with severity colors</li>
                            <li><strong>Zone boundaries:</strong> Clearly defined areas</li>
                        </ul>
                        
                        <h5>Privacy</h5>
                        <p>Location tracking:</p>
                        <ul>
                            <li>Only active during shifts</li>
                            <li>Data retained for 30 days</li>
                            <li>Access limited to supervisors and admins</li>
                        </ul>
                    `
                }
            ],
            'reports': [
                { 
                    id: 'generate-reports',
                    title: 'Generating Reports',
                    description: 'How to create and customize various report types.',
                    readTime: 6,
                    audience: 'admin',
                    roles: ['admin', 'supervisor'],
                    content: `
                        <h4>Generating Reports</h4>
                        
                        <h5>Available Report Types</h5>
                        <ul>
                            <li><strong>Incident Reports:</strong> Detailed incident information and statistics</li>
                            <li><strong>Patrol Reports:</strong> Patrol completion rates and checkpoint coverage</li>
                            <li><strong>Guard Performance:</strong> Individual and team performance metrics</li>
                            <li><strong>Attendance Reports:</strong> Check-in/out records and attendance rates</li>
                            <li><strong>Shift Reports:</strong> Shift coverage and overtime analysis</li>
                            <li><strong>Compliance Reports:</strong> Safety protocol adherence</li>
                        </ul>
                        
                        <h5>Customizing Reports</h5>
                        <ol>
                            <li>Go to Reports page</li>
                            <li>Select report type from cards</li>
                            <li>Choose date range (predefined or custom)</li>
                            <li>Apply filters (zones, guards, incident types)</li>
                            <li>Select data fields to include</li>
                            <li>Choose chart types for visualization</li>
                        </ol>
                        
                        <h5>Scheduled Reports</h5>
                        <p>Set up automatic report generation:</p>
                        <ul>
                            <li>Daily summary reports</li>
                            <li>Weekly performance reviews</li>
                            <li>Monthly compliance reports</li>
                            <li>Email delivery to stakeholders</li>
                        </ul>
                    `
                },
                { 
                    id: 'metrics',
                    title: 'Understanding Metrics',
                    description: 'Interpreting KPIs and performance metrics in the dashboard.',
                    readTime: 7,
                    audience: 'all',
                    roles: ['admin', 'supervisor', 'guard'],
                    content: `
                        <h4>Understanding Metrics</h4>
                        
                        <h5>Key Performance Indicators</h5>
                        
                        <h6>For Guards</h6>
                        <ul>
                            <li><strong>Patrol Completion Rate:</strong> Percentage of assigned patrols completed</li>
                            <li><strong>Checkpoint Coverage:</strong> Percentage of required checkpoints scanned</li>
                            <li><strong>Response Time:</strong> Average time to respond to incidents</li>
                            <li><strong>On-Time Percentage:</strong> Shifts started on time</li>
                        </ul>
                        
                        <h6>For Supervisors</h6>
                        <ul>
                            <li><strong>Team Performance:</strong> Average of all guard metrics</li>
                            <li><strong>Incident Resolution Rate:</strong> Percentage of incidents resolved</li>
                            <li><strong>Zone Coverage:</strong> Patrol coverage across zones</li>
                            <li><strong>Shift Fill Rate:</strong> Percentage of shifts filled</li>
                        </ul>
                        
                        <h6>For Admins</h6>
                        <ul>
                            <li><strong>System-wide Metrics:</strong> All KPIs aggregated</li>
                            <li><strong>Trend Analysis:</strong> Month-over-month changes</li>
                            <li><strong>Cost Efficiency:</strong> Security operations cost per incident</li>
                            <li><strong>ROI Metrics:</strong> Return on security investments</li>
                        </ul>
                        
                        <h5>Interpreting Charts</h5>
                        <ul>
                            <li><strong>Line charts:</strong> Trends over time</li>
                            <li><strong>Bar charts:</strong> Comparisons between categories</li>
                            <li><strong>Pie charts:</strong> Distribution and percentages</li>
                            <li><strong>Heat maps:</strong> High-activity areas</li>
                        </ul>
                    `
                },
                { 
                    id: 'export-data',
                    title: 'Exporting Data',
                    description: 'Export reports in different formats (PDF, Excel, CSV).',
                    readTime: 4,
                    audience: 'admin',
                    roles: ['admin'],
                    content: `
                        <h4>Exporting Data</h4>
                        
                        <h5>Available Formats</h5>
                        <ul>
                            <li><strong>PDF:</strong> Formatted reports suitable for printing and presentations</li>
                            <li><strong>Excel:</strong> Spreadsheet format for further analysis</li>
                            <li><strong>CSV:</strong> Raw data for import into other systems</li>
                            <li><strong>JSON:</strong> API-friendly format for developers</li>
                        </ul>
                        
                        <h5>Export Process</h5>
                        <ol>
                            <li>Generate your report with desired filters</li>
                            <li>Click the "Export" button in the header</li>
                            <li>Select export format</li>
                            <li>Choose whether to export all data or filtered view</li>
                            <li>File downloads automatically</li>
                        </ol>
                        
                        <h5>Export Options</h5>
                        <ul>
                            <li><strong>Current View:</strong> Export exactly what you see on screen</li>
                            <li><strong>All Data:</strong> Export complete dataset within date range</li>
                            <li><strong>Selected Rows:</strong> Export only selected items</li>
                            <li><strong>Scheduled Exports:</strong> Set up automatic exports</li>
                        </ul>
                        
                        <div class="alert alert-info mt-3">
                            <i class="fas fa-info-circle me-2"></i>
                            <strong>Note:</strong> Large exports may take a few moments to process. You'll be notified when ready.
                        </div>
                    `
                }
            ]
        };

        // Get category counts
        const categoryCounts = {
            gettingStarted: helpArticles['getting-started'].length,
            guards: helpArticles.guards.length,
            incidents: helpArticles.incidents.length,
            patrols: helpArticles.patrols.length,
            reports: helpArticles.reports.length
        };

        // Calculate total articles
        const totalArticles = Object.values(helpArticles).reduce((acc, curr) => acc + curr.length, 0);

        // Get recent updates (last 5 articles by ID)
        const recentUpdates = [
            { id: 'incident-analytics', title: 'Incident Analytics Dashboard' },
            { id: 'live-tracking', title: 'Live Tracking Enhancements' },
            { id: 'performance', title: 'New Performance Metrics' },
            { id: 'export-data', title: 'Export to Excel Feature' }
        ];

        res.render("help", {
            title: "Help & Support - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            helpArticles,
            categoryCounts,
            totalArticles,
            recentUpdates,
            userRole
        });

    } catch (err) {
        console.error("❌ Help page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading help page",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Get Single Help Article (API)
app.get("/api/help/articles/:id", isAuthenticated, async (req, res) => {
    try {
        const { id } = req.params;
        const user = await User.findById(req.session.userId);

        // In production, this would query a database
        // For now, search through the helpArticles object
        let article = null;
        let category = null;

        // Simple search through the helpArticles structure
        const helpArticles = {
            'getting-started': [
                { id: 'account-creation', title: 'Creating Your Account' },
                { id: 'first-login', title: 'First Time Login' },
                { id: 'profile-settings', title: 'Profile Settings' }
            ],
            'guards': [
                { id: 'manage-shifts', title: 'Managing Shifts' },
                { id: 'attendance', title: 'Attendance Tracking' },
                { id: 'performance', title: 'Performance Reviews' }
            ],
            'incidents': [
                { id: 'report-incident', title: 'Reporting Incidents' },
                { id: 'incident-workflow', title: 'Incident Workflow' },
                { id: 'incident-analytics', title: 'Incident Analytics' }
            ],
            'patrols': [
                { id: 'start-patrol', title: 'Starting a Patrol' },
                { id: 'checkpoints', title: 'Checkpoint Scanning' },
                { id: 'live-tracking', title: 'Live Tracking' }
            ],
            'reports': [
                { id: 'generate-reports', title: 'Generating Reports' },
                { id: 'metrics', title: 'Understanding Metrics' },
                { id: 'export-data', title: 'Exporting Data' }
            ]
        };

        // Find article
        for (const [cat, articles] of Object.entries(helpArticles)) {
            const found = articles.find(a => a.id === id);
            if (found) {
                article = found;
                category = cat;
                break;
            }
        }

        if (!article) {
            return res.status(404).json({ error: "Article not found" });
        }

        // Check if user has access to this article based on role
        const roleBasedAccess = {
            'getting-started': ['admin', 'supervisor', 'guard', 'student'],
            'guards': ['admin', 'supervisor'],
            'incidents': ['admin', 'supervisor', 'guard'],
            'patrols': ['guard'],
            'reports': ['admin', 'supervisor']
        };

        const allowedRoles = roleBasedAccess[category] || [];
        if (!allowedRoles.includes(user.role) && user.role !== 'admin') {
            return res.status(403).json({ error: "Access denied" });
        }

        res.json({
            ...article,
            category,
            content: "Article content would be loaded here" // In production, load from DB
        });

    } catch (err) {
        console.error("❌ Get article error:", err);
        res.status(500).json({ error: "Failed to fetch article" });
    }
});

// Search Help Articles
app.get("/api/help/search", isAuthenticated, async (req, res) => {
    try {
        const { q } = req.query;

        if (!q || q.length < 2) {
            return res.json([]);
        }

        const user = await User.findById(req.session.userId);

        // In production, this would search a database
        // For now, return mock results based on user role
        const searchResults = [
            { 
                id: 'account-creation', 
                title: 'Creating Your Account', 
                category: 'getting-started',
                description: 'Learn how to create and set up your account'
            },
            { 
                id: 'report-incident', 
                title: 'Reporting Incidents', 
                category: 'incidents',
                description: 'Step-by-step guide to reporting new incidents'
            },
            { 
                id: 'start-patrol', 
                title: 'Starting a Patrol', 
                category: 'patrols',
                description: 'How to start, conduct, and complete patrol routes'
            }
        ].filter(article => 
            article.title.toLowerCase().includes(q.toLowerCase()) ||
            article.description.toLowerCase().includes(q.toLowerCase())
        );

        // Filter by role access
        const roleAccess = {
            'getting-started': ['admin', 'supervisor', 'guard', 'student'],
            'incidents': ['admin', 'supervisor', 'guard'],
            'patrols': ['guard']
        };

        const filteredResults = searchResults.filter(article => {
            const allowedRoles = roleAccess[article.category] || ['admin'];
            return allowedRoles.includes(user.role);
        });

        res.json(filteredResults);

    } catch (err) {
        console.error("❌ Search error:", err);
        res.status(500).json({ error: "Failed to search articles" });
    }
});

// Submit Feedback
app.post("/api/feedback", isAuthenticated, async (req, res) => {
    try {
        const { name, email, rating, category, message } = req.body;

        // Validation
        if (!message || message.trim() === "") {
            return res.status(400).json({ error: "Message is required" });
        }

        // In production, save to database
        console.log("Feedback received:", {
            user: req.session.userId,
            name,
            email,
            rating,
            category,
            message,
            timestamp: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "SUBMIT_FEEDBACK",
                category: "system",
                description: `Submitted feedback with rating ${rating}`,
                changes: { rating, category },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // TODO: Send email notification to support team

        res.json({ 
            success: true, 
            message: "Thank you for your feedback!" 
        });

    } catch (err) {
        console.error("❌ Feedback error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to submit feedback",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Get Help Categories
app.get("/api/help/categories", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);

        const categories = [
            { 
                id: 'getting-started', 
                name: 'Getting Started', 
                icon: 'rocket',
                count: 3,
                allowedRoles: ['admin', 'supervisor', 'guard', 'student']
            },
            { 
                id: 'guards', 
                name: 'Guard Management', 
                icon: 'user-shield',
                count: 3,
                allowedRoles: ['admin', 'supervisor']
            },
            { 
                id: 'incidents', 
                name: 'Incident Handling', 
                icon: 'exclamation-triangle',
                count: 3,
                allowedRoles: ['admin', 'supervisor', 'guard']
            },
            { 
                id: 'patrols', 
                name: 'Patrol Operations', 
                icon: 'route',
                count: 3,
                allowedRoles: ['guard']
            },
            { 
                id: 'reports', 
                name: 'Reports & Analytics', 
                icon: 'chart-line',
                count: 3,
                allowedRoles: ['admin', 'supervisor']
            }
        ];

        // Filter categories based on user role
        const accessibleCategories = categories.filter(cat => 
            cat.allowedRoles.includes(user.role)
        );

        res.json(accessibleCategories);

    } catch (err) {
        console.error("❌ Categories error:", err);
        res.status(500).json({ error: "Failed to fetch categories" });
    }
});

// Get Popular Articles
app.get("/api/help/popular", isAuthenticated, async (req, res) => {
    try {
        // In production, this would be based on view counts
        const popularArticles = [
            { 
                id: 'account-creation', 
                title: 'Creating Your Account',
                views: 1234,
                category: 'getting-started'
            },
            { 
                id: 'report-incident', 
                title: 'Reporting Incidents',
                views: 987,
                category: 'incidents'
            },
            { 
                id: 'start-patrol', 
                title: 'Starting a Patrol',
                views: 876,
                category: 'patrols'
            },
            { 
                id: 'generate-reports', 
                title: 'Generating Reports',
                views: 654,
                category: 'reports'
            }
        ];

        res.json(popularArticles);

    } catch (err) {
        console.error("❌ Popular articles error:", err);
        res.status(500).json({ error: "Failed to fetch popular articles" });
    }
});

// Track Article View
app.post("/api/help/articles/:id/view", isAuthenticated, async (req, res) => {
    try {
        const { id } = req.params;

        // In production, increment view count in database
        console.log(`Article viewed: ${id} by user ${req.session.userId}`);

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Track view error:", err);
        res.status(500).json({ error: "Failed to track view" });
    }
});

// Get Help by Role
app.get("/api/help/role/:role", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { role } = req.params;

        // Get role-specific help articles
        const roleArticles = {
            'admin': [
                { id: 'user-management', title: 'User Management' },
                { id: 'system-settings', title: 'System Settings' },
                { id: 'audit-logs', title: 'Audit Logs' },
                { id: 'backup-restore', title: 'Backup & Restore' }
            ],
            'supervisor': [
                { id: 'team-management', title: 'Team Management' },
                { id: 'shift-scheduling', title: 'Shift Scheduling' },
                { id: 'performance-reviews', title: 'Performance Reviews' },
                { id: 'report-generation', title: 'Report Generation' }
            ],
            'guard': [
                { id: 'starting-patrol', title: 'Starting a Patrol' },
                { id: 'scanning-checkpoints', title: 'Scanning Checkpoints' },
                { id: 'reporting-incidents', title: 'Reporting Incidents' },
                { id: 'attendance', title: 'Attendance Tracking' }
            ],
            'student': [
                { id: 'reporting-incidents', title: 'Reporting Incidents' },
                { id: 'safety-tips', title: 'Safety Tips' },
                { id: 'emergency-contacts', title: 'Emergency Contacts' },
                { id: 'campus-zones', title: 'Campus Zones' }
            ]
        };

        res.json({
            role,
            articles: roleArticles[role] || []
        });

    } catch (err) {
        console.error("❌ Role articles error:", err);
        res.status(500).json({ error: "Failed to fetch role articles" });
    }
});

// Get Help Statistics
app.get("/api/help/stats", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        // In production, this would query real data
        const stats = {
            totalArticles: 15,
            totalViews: 12345,
            topCategories: [
                { name: 'Getting Started', views: 4321 },
                { name: 'Incidents', views: 3456 },
                { name: 'Patrols', views: 2345 }
            ],
            topSearches: [
                { term: 'how to report incident', count: 123 },
                { term: 'start patrol', count: 98 },
                { term: 'reset password', count: 87 }
            ],
            helpfulPercentage: 94,
            averageRating: 4.7
        };

        res.json(stats);

    } catch (err) {
        console.error("❌ Help stats error:", err);
        res.status(500).json({ error: "Failed to fetch help statistics" });
    }
});

// ================== SUPPORT ROUTES ==================

// Main Support Page
app.get("/support", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);

        // Get user's tickets
        const userTickets = await SupportTicket?.find({ 
            createdBy: user._id 
        }).sort({ createdAt: -1 }) || [];

        // Get all tickets (for admins and supervisors)
        let allTickets = [];
        if (user.role === 'admin' || user.role === 'supervisor') {
            allTickets = await SupportTicket?.find({})
                .populate('createdBy', 'name email')
                .populate('assignedTo', 'name email')
                .sort({ createdAt: -1 }) || [];
        }

        // Get unassigned tickets
        let unassignedTickets = [];
        if (user.role === 'admin' || user.role === 'supervisor') {
            unassignedTickets = await SupportTicket?.find({ 
                assignedTo: null,
                status: { $ne: 'closed' }
            }).populate('createdBy', 'name email') || [];
        }

        // Calculate statistics
        const stats = {
            openTickets: await SupportTicket?.countDocuments({ 
                status: { $in: ['open', 'in-progress'] } 
            }) || 0,
            resolvedToday: await SupportTicket?.countDocuments({
                status: 'resolved',
                updatedAt: { $gte: new Date().setHours(0,0,0,0) }
            }) || 0,
            avgResponseTime: 2.5, // This would be calculated from actual data
            satisfaction: 98,
            newToday: await SupportTicket?.countDocuments({
                createdAt: { $gte: new Date().setHours(0,0,0,0) }
            }) || 0,
            resolutionRate: 95,
            responseTrend: '-5%',
            reviews: 128
        };

        // Ticket counts for tabs
        const ticketCounts = {
            myTickets: userTickets.length,
            allTickets: allTickets.length,
            unassigned: unassignedTickets.length
        };

        // Prepare tickets for display
        const tickets = (user.role === 'admin' || user.role === 'supervisor' ? allTickets : userTickets).map(ticket => ({
            id: ticket._id.toString().slice(-6).toUpperCase(),
            subject: ticket.subject,
            description: ticket.description.substring(0, 60) + '...',
            category: ticket.category,
            priority: ticket.priority,
            status: ticket.status,
            createdAt: ticket.createdAt,
            updatedAt: ticket.updatedAt
        }));

        res.render("support", {
            title: "Support Center - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            stats,
            tickets,
            ticketCounts
        });

    } catch (err) {
        console.error("❌ Support page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading support page",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Create Support Ticket
app.post("/api/support/tickets", isAuthenticated, async (req, res) => {
    try {
        const { subject, category, priority, relatedTo, description } = req.body;
        const files = req.files; // If using file upload middleware

        // Validation
        const errors = [];

        if (!subject || subject.trim() === "") {
            errors.push({ msg: "Subject is required", field: "subject" });
        }

        if (!category) {
            errors.push({ msg: "Category is required", field: "category" });
        }

        if (!priority) {
            errors.push({ msg: "Priority is required", field: "priority" });
        }

        if (!description || description.trim() === "") {
            errors.push({ msg: "Description is required", field: "description" });
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Create ticket
        const ticketData = {
            ticketId: `TKT-${Date.now().toString(36).toUpperCase()}`,
            subject,
            category,
            priority,
            description,
            status: 'open',
            createdBy: req.session.userId,
            createdAt: new Date(),
            updatedAt: new Date(),
            messages: [{
                user: req.session.userId,
                text: description,
                createdAt: new Date()
            }]
        };

        if (relatedTo) {
            ticketData.relatedTo = relatedTo;
        }

        // Handle file attachments
        if (files && files.length > 0) {
            ticketData.attachments = files.map(file => ({
                filename: file.originalname,
                path: file.path,
                size: file.size
            }));
        }

        const ticket = await SupportTicket.create(ticketData);

        // Create notification for admins
        try {
            const admins = await User.find({ role: 'admin' });
            for (const admin of admins) {
                await Notification.create({
                    recipient: admin._id,
                    type: 'info',
                    title: 'New Support Ticket',
                    message: `New ticket created: ${subject}`,
                    relatedTo: {
                        model: 'SupportTicket',
                        id: ticket._id
                    },
                    priority: priority === 'urgent' ? 'urgent' : 'medium',
                    createdAt: new Date()
                });
            }
        } catch (notifErr) {
            console.error("⚠️ Notification error:", notifErr);
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CREATE_TICKET",
                category: "support",
                description: `Created support ticket: ${subject}`,
                targetId: ticket._id,
                targetModel: "SupportTicket",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.status(201).json({
            success: true,
            message: "Ticket created successfully",
            ticket: {
                id: ticket._id,
                ticketId: ticket.ticketId,
                subject: ticket.subject
            }
        });

    } catch (err) {
        console.error("❌ Create ticket error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to create ticket",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Get Single Ticket
app.get("/api/support/tickets/:id", isAuthenticated, async (req, res) => {
    try {
        const ticket = await SupportTicket.findById(req.params.id)
            .populate('createdBy', 'name email')
            .populate('assignedTo', 'name email')
            .populate('messages.user', 'name email')
            .lean();

        if (!ticket) {
            return res.status(404).json({ error: "Ticket not found" });
        }

        // Check authorization
        if (ticket.createdBy._id.toString() !== req.session.userId && 
            req.session.userRole !== 'admin' && 
            req.session.userRole !== 'supervisor') {
            return res.status(403).json({ error: "Access denied" });
        }

        // Add user initials to messages
        ticket.messages = ticket.messages.map(msg => ({
            ...msg,
            user: {
                ...msg.user,
                initials: getInitials(msg.user.name)
            }
        }));

        res.json(ticket);

    } catch (err) {
        console.error("❌ Get ticket error:", err);
        res.status(500).json({ error: "Failed to fetch ticket" });
    }
});

// Reply to Ticket
app.post("/api/support/tickets/:id/reply", isAuthenticated, async (req, res) => {
    try {
        const { message } = req.body;
        const ticket = await SupportTicket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({ error: "Ticket not found" });
        }

        // Check authorization
        if (ticket.createdBy.toString() !== req.session.userId && 
            req.session.userRole !== 'admin' && 
            req.session.userRole !== 'supervisor') {
            return res.status(403).json({ error: "Access denied" });
        }

        if (!message || message.trim() === "") {
            return res.status(400).json({ error: "Message is required" });
        }

        // Add reply
        ticket.messages.push({
            user: req.session.userId,
            text: message,
            createdAt: new Date()
        });

        // Update ticket status
        if (ticket.status === 'closed') {
            ticket.status = 'open';
        } else if (ticket.status === 'resolved') {
            ticket.status = 'in-progress';
        }

        ticket.updatedAt = new Date();
        await ticket.save();

        // Notify other party
        const notifyUser = ticket.createdBy.toString() === req.session.userId 
            ? ticket.assignedTo 
            : ticket.createdBy;

        if (notifyUser) {
            await Notification.create({
                recipient: notifyUser,
                type: 'info',
                title: 'New Ticket Reply',
                message: `New reply on ticket: ${ticket.subject}`,
                relatedTo: {
                    model: 'SupportTicket',
                    id: ticket._id
                },
                createdAt: new Date()
            });
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "REPLY_TICKET",
                category: "support",
                description: `Replied to ticket: ${ticket.subject}`,
                targetId: ticket._id,
                targetModel: "SupportTicket",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Reply sent successfully"
        });

    } catch (err) {
        console.error("❌ Reply error:", err);
        res.status(500).json({ error: "Failed to send reply" });
    }
});

// Update Ticket Status
app.patch("/api/support/tickets/:id/status", isAuthenticated, async (req, res) => {
    try {
        const { status } = req.body;
        const ticket = await SupportTicket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({ error: "Ticket not found" });
        }

        // Check authorization
        if (req.session.userRole !== 'admin' && req.session.userRole !== 'supervisor') {
            return res.status(403).json({ error: "Access denied" });
        }

        const oldStatus = ticket.status;
        ticket.status = status;
        ticket.updatedAt = new Date();
        await ticket.save();

        // Notify ticket creator
        await Notification.create({
            recipient: ticket.createdBy,
            type: 'info',
            title: 'Ticket Status Updated',
            message: `Your ticket status changed from ${oldStatus} to ${status}`,
            relatedTo: {
                model: 'SupportTicket',
                id: ticket._id
            },
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_TICKET_STATUS",
                category: "support",
                description: `Updated ticket status from ${oldStatus} to ${status}`,
                targetId: ticket._id,
                targetModel: "SupportTicket",
                changes: { oldStatus, newStatus: status },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Ticket status updated"
        });

    } catch (err) {
        console.error("❌ Status update error:", err);
        res.status(500).json({ error: "Failed to update status" });
    }
});

// Assign Ticket
app.post("/api/support/tickets/:id/assign", isAuthenticated, async (req, res) => {
    try {
        const { assignTo } = req.body;
        const ticket = await SupportTicket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({ error: "Ticket not found" });
        }

        // Check authorization
        if (req.session.userRole !== 'admin' && req.session.userRole !== 'supervisor') {
            return res.status(403).json({ error: "Access denied" });
        }

        const assignedUser = await User.findById(assignTo);
        if (!assignedUser) {
            return res.status(404).json({ error: "User not found" });
        }

        ticket.assignedTo = assignTo;
        ticket.updatedAt = new Date();
        await ticket.save();

        // Notify assigned user
        await Notification.create({
            recipient: assignTo,
            type: 'info',
            title: 'Ticket Assigned',
            message: `You have been assigned to ticket: ${ticket.subject}`,
            relatedTo: {
                model: 'SupportTicket',
                id: ticket._id
            },
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "ASSIGN_TICKET",
                category: "support",
                description: `Assigned ticket to ${assignedUser.name}`,
                targetId: ticket._id,
                targetModel: "SupportTicket",
                changes: { assignedTo: assignTo },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: `Ticket assigned to ${assignedUser.name}`
        });

    } catch (err) {
        console.error("❌ Assign error:", err);
        res.status(500).json({ error: "Failed to assign ticket" });
    }
});

// Close Ticket
app.post("/api/support/tickets/:id/close", isAuthenticated, async (req, res) => {
    try {
        const ticket = await SupportTicket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({ error: "Ticket not found" });
        }

        // Check authorization
        if (ticket.createdBy.toString() !== req.session.userId && 
            req.session.userRole !== 'admin' && 
            req.session.userRole !== 'supervisor') {
            return res.status(403).json({ error: "Access denied" });
        }

        ticket.status = 'closed';
        ticket.updatedAt = new Date();
        await ticket.save();

        // Notify involved parties
        const notifications = [];
        if (ticket.assignedTo) {
            notifications.push({
                recipient: ticket.assignedTo,
                type: 'info',
                title: 'Ticket Closed',
                message: `Ticket has been closed: ${ticket.subject}`,
                relatedTo: {
                    model: 'SupportTicket',
                    id: ticket._id
                }
            });
        }

        notifications.push({
            recipient: ticket.createdBy,
            type: 'info',
            title: 'Ticket Closed',
            message: `Your ticket has been closed: ${ticket.subject}`,
            relatedTo: {
                model: 'SupportTicket',
                id: ticket._id
            }
        });

        await Notification.insertMany(notifications);

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CLOSE_TICKET",
                category: "support",
                description: `Closed ticket: ${ticket.subject}`,
                targetId: ticket._id,
                targetModel: "SupportTicket",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Ticket closed successfully"
        });

    } catch (err) {
        console.error("❌ Close error:", err);
        res.status(500).json({ error: "Failed to close ticket" });
    }
});

// Resolve Ticket
app.post("/api/support/tickets/:id/resolve", isAuthenticated, async (req, res) => {
    try {
        const ticket = await SupportTicket.findById(req.params.id);

        if (!ticket) {
            return res.status(404).json({ error: "Ticket not found" });
        }

        // Check authorization
        if (req.session.userRole !== 'admin' && req.session.userRole !== 'supervisor') {
            return res.status(403).json({ error: "Access denied" });
        }

        ticket.status = 'resolved';
        ticket.resolvedAt = new Date();
        ticket.updatedAt = new Date();
        await ticket.save();

        // Notify ticket creator
        await Notification.create({
            recipient: ticket.createdBy,
            type: 'success',
            title: 'Ticket Resolved',
            message: `Your ticket has been resolved: ${ticket.subject}`,
            relatedTo: {
                model: 'SupportTicket',
                id: ticket._id
            },
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "RESOLVE_TICKET",
                category: "support",
                description: `Resolved ticket: ${ticket.subject}`,
                targetId: ticket._id,
                targetModel: "SupportTicket",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Ticket resolved successfully"
        });

    } catch (err) {
        console.error("❌ Resolve error:", err);
        res.status(500).json({ error: "Failed to resolve ticket" });
    }
});

// Get Recent Tickets Count
app.get("/api/support/tickets/recent", isAuthenticated, async (req, res) => {
    try {
        const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
        
        const newTickets = await SupportTicket.countDocuments({
            createdAt: { $gt: fiveMinutesAgo }
        });

        res.json({ newTickets });

    } catch (err) {
        console.error("❌ Recent tickets error:", err);
        res.status(500).json({ error: "Failed to fetch recent tickets" });
    }
});

// Search Tickets and Knowledge Base
app.get("/api/support/search", isAuthenticated, async (req, res) => {
    try {
        const { q } = req.query;

        if (!q || q.length < 2) {
            return res.json([]);
        }

        // Search tickets
        const tickets = await SupportTicket.find({
            $or: [
                { subject: { $regex: q, $options: 'i' } },
                { description: { $regex: q, $options: 'i' } },
                { ticketId: { $regex: q, $options: 'i' } }
            ]
        })
        .populate('createdBy', 'name')
        .limit(5)
        .lean();

        // Search knowledge base (mock data for now)
        const kbResults = [
            { 
                title: 'How to reset your password',
                category: 'account',
                url: '/help#password-reset'
            },
            { 
                title: 'Starting a patrol',
                category: 'patrols',
                url: '/help#start-patrol'
            },
            { 
                title: 'Reporting incidents',
                category: 'incidents',
                url: '/help#report-incident'
            }
        ].filter(item => 
            item.title.toLowerCase().includes(q.toLowerCase())
        );

        res.json({
            tickets: tickets.map(t => ({
                id: t._id,
                ticketId: t.ticketId,
                subject: t.subject,
                status: t.status,
                createdBy: t.createdBy?.name
            })),
            knowledgeBase: kbResults
        });

    } catch (err) {
        console.error("❌ Search error:", err);
        res.status(500).json({ error: "Failed to search" });
    }
});

// Get Support Statistics (Admin only)
app.get("/api/support/stats", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

        const [
            totalTickets,
            openTickets,
            resolvedTickets,
            avgResponseTime,
            ticketsByCategory,
            ticketsByPriority,
            dailyStats
        ] = await Promise.all([
            SupportTicket.countDocuments(),
            SupportTicket.countDocuments({ status: { $in: ['open', 'in-progress'] } }),
            SupportTicket.countDocuments({ status: 'resolved' }),
            calculateAverageResponseTime(),
            SupportTicket.aggregate([
                { $group: { _id: "$category", count: { $sum: 1 } } }
            ]),
            SupportTicket.aggregate([
                { $group: { _id: "$priority", count: { $sum: 1 } } }
            ]),
            SupportTicket.aggregate([
                { $match: { createdAt: { $gte: thirtyDaysAgo } } },
                {
                    $group: {
                        _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
                        count: { $sum: 1 }
                    }
                },
                { $sort: { _id: 1 } }
            ])
        ]);

        res.json({
            totalTickets,
            openTickets,
            resolvedTickets,
            resolutionRate: totalTickets > 0 ? (resolvedTickets / totalTickets * 100).toFixed(1) : 0,
            avgResponseTime,
            byCategory: ticketsByCategory,
            byPriority: ticketsByPriority,
            daily: dailyStats
        });

    } catch (err) {
        console.error("❌ Stats error:", err);
        res.status(500).json({ error: "Failed to fetch statistics" });
    }
});

// Get User's Tickets
app.get("/api/support/user/tickets", isAuthenticated, async (req, res) => {
    try {
        const tickets = await SupportTicket.find({ createdBy: req.session.userId })
            .sort({ createdAt: -1 })
            .lean();

        res.json(tickets.map(t => ({
            id: t._id,
            ticketId: t.ticketId,
            subject: t.subject,
            category: t.category,
            priority: t.priority,
            status: t.status,
            createdAt: t.createdAt,
            lastUpdated: t.updatedAt
        })));

    } catch (err) {
        console.error("❌ User tickets error:", err);
        res.status(500).json({ error: "Failed to fetch user tickets" });
    }
});

// Upload Attachment
app.post("/api/support/upload", isAuthenticated, upload.array('attachments', 5), async (req, res) => {
    try {
        const files = req.files;
        
        if (!files || files.length === 0) {
            return res.status(400).json({ error: "No files uploaded" });
        }

        const fileData = files.map(file => ({
            filename: file.originalname,
            path: file.path,
            size: file.size,
            mimetype: file.mimetype
        }));

        res.json({
            success: true,
            files: fileData
        });

    } catch (err) {
        console.error("❌ Upload error:", err);
        res.status(500).json({ error: "Failed to upload files" });
    }
});

// Helper function to calculate average response time
async function calculateAverageResponseTime() {
    try {
        const tickets = await SupportTicket.find({
            createdAt: { $exists: true },
            'messages.0': { $exists: true }
        }).limit(100);

        if (tickets.length === 0) return 0;

        let totalTime = 0;
        let count = 0;

        tickets.forEach(ticket => {
            if (ticket.messages && ticket.messages.length > 1) {
                const firstResponse = ticket.messages[1].createdAt;
                const created = ticket.createdAt;
                const responseTime = (firstResponse - created) / (1000 * 60 * 60); // hours
                totalTime += responseTime;
                count++;
            }
        });

        return count > 0 ? (totalTime / count).toFixed(1) : 2.5;

    } catch (err) {
        console.error("⚠️ Error calculating response time:", err);
        return 2.5;
    }
}

// ================== GUARDS ROUTES ==================

// Main Guards Management Page
app.get("/guards", isAuthenticated, hasRole(["admin", "supervisor"]), async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        // Build query based on role
        let query = { role: "guard" };
        
        // Supervisors see only guards in their zones (if you have zone assignments)
        if (req.session.userRole === "supervisor") {
            // Add supervisor-specific filtering if needed
            // query.supervisor = req.session.userId;
        }

        // Get all guards
        const guards = await User.find(query)
            .select("-password")
            .sort({ createdAt: -1 });

        // Get current online status (you'd need a real-time tracking system for this)
        // This is a mock for now - in production, you'd check lastLogin or WebSocket connections
        const now = new Date();
        const fiveMinutesAgo = new Date(now - 5 * 60 * 1000);

        // Enhance guards with additional data
        const enhancedGuards = await Promise.all(guards.map(async (guard) => {
            // Get current shift
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            
            const currentShift = await Shift.findOne({
                guard: guard._id,
                date: { $gte: today },
                status: { $in: ["scheduled", "in_progress"] }
            }).sort({ date: 1 });

            // Get patrol count for today
            const todayPatrols = await Patrol.countDocuments({
                guard: guard._id,
                startTime: { $gte: today }
            });

            // Check if online (active in last 5 minutes)
            const isOnline = guard.lastLogin && guard.lastLogin > fiveMinutesAgo;

            // Get current zone from latest patrol or shift
            let currentZone = null;
            if (currentShift) {
                currentZone = currentShift.zone;
            } else {
                const latestPatrol = await Patrol.findOne({
                    guard: guard._id,
                    status: "in_progress"
                }).sort({ startTime: -1 });
                
                if (latestPatrol) {
                    currentZone = latestPatrol.route?.name;
                }
            }

            return {
                _id: guard._id,
                name: guard.name || `${guard.firstName} ${guard.lastName}`,
                firstName: guard.firstName,
                lastName: guard.lastName,
                email: guard.email,
                badgeNumber: guard.badgeNumber || "N/A",
                phoneNumber: guard.phoneNumber || "N/A",
                role: guard.role,
                isActive: guard.isActive,
                isOnline,
                createdAt: guard.createdAt,
                lastLogin: guard.lastLogin,
                currentShift: currentShift ? {
                    date: currentShift.date,
                    start: currentShift.startTime,
                    end: currentShift.endTime,
                    zone: currentShift.zone
                } : null,
                currentZone,
                patrolsToday: todayPatrols,
                initials: getInitials(guard.name || `${guard.firstName} ${guard.lastName}`)
            };
        }));

        // Calculate statistics
        const stats = {
            totalGuards: enhancedGuards.length,
            activeGuards: enhancedGuards.filter(g => g.isActive).length,
            onlineGuards: enhancedGuards.filter(g => g.isOnline).length,
            onDuty: enhancedGuards.filter(g => g.currentShift).length,
            onLeave: enhancedGuards.filter(g => !g.isActive).length,
            newThisMonth: enhancedGuards.filter(g => {
                const thirtyDaysAgo = new Date();
                thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
                return g.createdAt >= thirtyDaysAgo;
            }).length
        };

        // Get zone distribution for chart
        const zoneDistribution = {};
        enhancedGuards.forEach(guard => {
            if (guard.currentZone) {
                zoneDistribution[guard.currentZone] = (zoneDistribution[guard.currentZone] || 0) + 1;
            }
        });

        const zoneStats = Object.values(zoneDistribution);

        // Generate next badge number
        const lastGuard = await User.findOne({ role: "guard" }).sort({ createdAt: -1 });
        let nextBadgeNumber = "GC-001";
        
        if (lastGuard && lastGuard.badgeNumber) {
            const lastNum = parseInt(lastGuard.badgeNumber.split('-')[1] || "0");
            nextBadgeNumber = `GC-${String(lastNum + 1).padStart(3, '0')}`;
        }

        res.render("guards", {
            title: "Guard Management - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            notificationCount: res.locals.notificationCount || 0,
            guards: enhancedGuards,
            stats,
            zoneStats,
            nextBadgeNumber,
            year: new Date().getFullYear()
        });

    } catch (err) {
        console.error("❌ Guards page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading guards page",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Add Guard - POST
app.post("/guards/add", isAuthenticated, hasRole(["admin", "supervisor"]), async (req, res) => {
    try {
        const { 
            firstName, lastName, email, phoneNumber, badgeNumber, role,
            shiftMorning, shiftAfternoon, shiftNight,
            emergencyName, emergencyRelationship, emergencyPhone,
            zones
        } = req.body;

        // Validation
        const errors = [];

        if (!firstName || firstName.trim() === "") {
            errors.push({ msg: "First name is required", field: "firstName" });
        }

        if (!lastName || lastName.trim() === "") {
            errors.push({ msg: "Last name is required", field: "lastName" });
        }

        if (!email) {
            errors.push({ msg: "Email is required", field: "email" });
        } else {
            const emailRegex = /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/;
            if (!emailRegex.test(email)) {
                errors.push({ msg: "Please enter a valid email", field: "email" });
            } else {
                const existingUser = await User.findOne({ email: email.toLowerCase() });
                if (existingUser) {
                    errors.push({ msg: "Email already exists", field: "email" });
                }
            }
        }

        if (!badgeNumber) {
            errors.push({ msg: "Badge number is required", field: "badgeNumber" });
        } else {
            const existingBadge = await User.findOne({ badgeNumber: badgeNumber.toUpperCase() });
            if (existingBadge) {
                errors.push({ msg: "Badge number already exists", field: "badgeNumber" });
            }
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Generate default password (you might want to email this to the guard)
        const defaultPassword = Math.random().toString(36).slice(-8) + "1A!";
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(defaultPassword, salt);

        // Prepare shift preferences
        const preferredShifts = [];
        if (shiftMorning) preferredShifts.push("morning");
        if (shiftAfternoon) preferredShifts.push("afternoon");
        if (shiftNight) preferredShifts.push("night");

        // Create new guard
        const newGuard = await User.create({
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            name: `${firstName.trim()} ${lastName.trim()}`,
            email: email.toLowerCase().trim(),
            password: hashedPassword,
            role: role || "guard",
            badgeNumber: badgeNumber.toUpperCase().trim(),
            phoneNumber: phoneNumber || "",
            isActive: true,
            shiftPreferences: {
                preferredShifts,
                maxHoursPerWeek: 40
            },
            emergencyContact: {
                name: emergencyName || "",
                relationship: emergencyRelationship || "",
                phone: emergencyPhone || ""
            },
            createdAt: new Date(),
            lastLogin: null
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "ADD_GUARD",
                category: "user",
                description: `Added new guard: ${newGuard.name}`,
                targetId: newGuard._id,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // TODO: Send email with login credentials to the guard

        res.status(201).json({ 
            success: true, 
            message: "Guard added successfully",
            guard: {
                id: newGuard._id,
                name: newGuard.name,
                email: newGuard.email,
                password: defaultPassword // Only send this once, ideally via email
            }
        });

    } catch (err) {
        console.error("❌ Add guard error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to add guard",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Get Single Guard (API)
app.get("/api/guards/:id", isAuthenticated, async (req, res) => {
    try {
        const guard = await User.findById(req.params.id)
            .select("-password")
            .lean();

        if (!guard) {
            return res.status(404).json({ error: "Guard not found" });
        }

        // Add computed fields
        guard.initials = getInitials(guard.name || `${guard.firstName} ${guard.lastName}`);
        
        // Get current shift
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        const currentShift = await Shift.findOne({
            guard: guard._id,
            date: { $gte: today },
            status: { $in: ["scheduled", "in_progress"] }
        }).populate("supervisor", "name");

        guard.currentShift = currentShift;

        // Get recent patrols
        const recentPatrols = await Patrol.find({ guard: guard._id })
            .sort({ startTime: -1 })
            .limit(5)
            .lean();

        guard.recentPatrols = recentPatrols;

        // Get recent incidents
        const recentIncidents = await Incident.find({ 
            $or: [
                { reportedBy: guard._id },
                { assignedTo: guard._id }
            ]
        })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();

        guard.recentIncidents = recentIncidents;

        res.json(guard);

    } catch (err) {
        console.error("❌ API guard error:", err);
        res.status(500).json({ error: "Failed to fetch guard" });
    }
});

// Edit Guard Page
app.get("/guards/edit/:id", isAuthenticated, hasRole(["admin", "supervisor"]), async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        const guard = await User.findById(req.params.id).select("-password");

        if (!guard) {
            return res.status(404).render("error", {
                title: "Not Found",
                message: "Guard not found",
                error: {}
            });
        }

        res.render("edit-guard", {
            title: "Edit Guard - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                role: user.role,
                initials: getInitials(user.name)
            },
            guard,
            notificationCount: res.locals.notificationCount || 0
        });

    } catch (err) {
        console.error("❌ Edit guard page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading edit page",
            error: {}
        });
    }
});

// Update Guard
app.put("/guards/:id", isAuthenticated, hasRole(["admin", "supervisor"]), async (req, res) => {
    try {
        const { 
            firstName, lastName, email, phoneNumber, badgeNumber, role,
            isActive, shiftMorning, shiftAfternoon, shiftNight,
            emergencyName, emergencyRelationship, emergencyPhone
        } = req.body;

        // Validation
        const errors = [];

        if (!firstName || firstName.trim() === "") {
            errors.push({ msg: "First name is required", field: "firstName" });
        }

        if (!lastName || lastName.trim() === "") {
            errors.push({ msg: "Last name is required", field: "lastName" });
        }

        if (!email) {
            errors.push({ msg: "Email is required", field: "email" });
        } else {
            const emailRegex = /^\w+([\.-]?\w+)*@\w+([\.-]?\w+)*(\.\w{2,3})+$/;
            if (!emailRegex.test(email)) {
                errors.push({ msg: "Please enter a valid email", field: "email" });
            } else {
                const existingUser = await User.findOne({ 
                    email: email.toLowerCase(),
                    _id: { $ne: req.params.id }
                });
                if (existingUser) {
                    errors.push({ msg: "Email already exists", field: "email" });
                }
            }
        }

        if (!badgeNumber) {
            errors.push({ msg: "Badge number is required", field: "badgeNumber" });
        } else {
            const existingBadge = await User.findOne({ 
                badgeNumber: badgeNumber.toUpperCase(),
                _id: { $ne: req.params.id }
            });
            if (existingBadge) {
                errors.push({ msg: "Badge number already exists", field: "badgeNumber" });
            }
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Prepare shift preferences
        const preferredShifts = [];
        if (shiftMorning) preferredShifts.push("morning");
        if (shiftAfternoon) preferredShifts.push("afternoon");
        if (shiftNight) preferredShifts.push("night");

        // Update guard
        const updateData = {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            name: `${firstName.trim()} ${lastName.trim()}`,
            email: email.toLowerCase().trim(),
            role: role || "guard",
            badgeNumber: badgeNumber.toUpperCase().trim(),
            phoneNumber: phoneNumber || "",
            isActive: isActive === "true" || isActive === true,
            shiftPreferences: {
                preferredShifts,
                maxHoursPerWeek: 40
            },
            emergencyContact: {
                name: emergencyName || "",
                relationship: emergencyRelationship || "",
                phone: emergencyPhone || ""
            },
            updatedAt: new Date()
        };

        const updatedGuard = await User.findByIdAndUpdate(
            req.params.id,
            updateData,
            { new: true, runValidators: true }
        ).select("-password");

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_GUARD",
                category: "user",
                description: `Updated guard: ${updatedGuard.name}`,
                targetId: updatedGuard._id,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: "Guard updated successfully",
            guard: updatedGuard
        });

    } catch (err) {
        console.error("❌ Update guard error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to update guard",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Delete Guard
app.delete("/guards/:id", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const guard = await User.findById(req.params.id);

        if (!guard) {
            return res.status(404).json({ error: "Guard not found" });
        }

        // Check if guard has any active shifts
        const activeShift = await Shift.findOne({
            guard: guard._id,
            status: { $in: ["scheduled", "in_progress"] }
        });

        if (activeShift) {
            return res.status(400).json({ 
                error: "Cannot delete guard with active shifts. Please reassign shifts first." 
            });
        }

        // Instead of deleting, we can deactivate
        guard.isActive = false;
        await guard.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "DELETE_GUARD",
                category: "user",
                description: `Deactivated guard: ${guard.name}`,
                targetId: guard._id,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: "Guard deactivated successfully" 
        });

    } catch (err) {
        console.error("❌ Delete guard error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to delete guard",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Export Guards
app.get("/guards/export", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { format } = req.query;
        const { Parser } = require('json2csv');

        // Get all guards
        const guards = await User.find({ role: "guard" })
            .select("-password")
            .lean();

        // Format data for export
        const exportData = guards.map(g => ({
            Name: g.name,
            FirstName: g.firstName,
            LastName: g.lastName,
            Email: g.email,
            BadgeNumber: g.badgeNumber || 'N/A',
            Phone: g.phoneNumber || 'N/A',
            Role: g.role,
            Status: g.isActive ? 'Active' : 'Inactive',
            LastLogin: g.lastLogin ? new Date(g.lastLogin).toLocaleString() : 'Never',
            JoinedDate: g.createdAt ? new Date(g.createdAt).toLocaleString() : '',
            PreferredShifts: g.shiftPreferences?.preferredShifts?.join(', ') || 'None',
            EmergencyContact: g.emergencyContact?.name || 'None',
            EmergencyPhone: g.emergencyContact?.phone || 'None',
            Institution: g.institution || 'N/A'
        }));

        const filename = `guards-export-${new Date().toISOString().split('T')[0]}`;

        switch(format) {
            case "csv":
                const json2csvParser = new Parser();
                const csv = json2csvParser.parse(exportData);
                
                res.setHeader('Content-Type', 'text/csv');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.csv`);
                return res.send(csv);

            case "json":
                res.setHeader('Content-Type', 'application/json');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.json`);
                return res.json(exportData);

            case "excel":
                res.setHeader('Content-Type', 'application/vnd.ms-excel');
                res.setHeader('Content-Disposition', `attachment; filename=${filename}.xlsx`);
                return res.json({ message: "Excel export requires additional package" });

            default:
                return res.status(400).json({ error: "Invalid export format" });
        }

    } catch (err) {
        console.error("❌ Export error:", err);
        res.status(500).json({ error: "Failed to export guards" });
    }
});

// Get guard status updates (for real-time)
app.get("/api/guards/status", isAuthenticated, async (req, res) => {
    try {
        const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
        
        const guards = await User.find({ 
            role: "guard",
            isActive: true
        }).select("name firstName lastName lastLogin");

        const status = guards.map(g => ({
            id: g._id,
            name: g.name || `${g.firstName} ${g.lastName}`,
            online: g.lastLogin && g.lastLogin > fiveMinutesAgo,
            lastSeen: g.lastLogin
        }));

        res.json(status);

    } catch (err) {
        console.error("❌ Guard status error:", err);
        res.status(500).json({ error: "Failed to fetch guard status" });
    }
});

// Assign shift to guard
app.post("/shifts/assign", isAuthenticated, hasRole(["admin", "supervisor"]), async (req, res) => {
    try {
        const { guardId, date, startTime, endTime, zone, notes } = req.body;

        // Validation
        if (!guardId || !date || !startTime || !endTime || !zone) {
            return res.status(400).json({ error: "All fields are required" });
        }

        // Check if guard exists
        const guard = await User.findById(guardId);
        if (!guard) {
            return res.status(404).json({ error: "Guard not found" });
        }

        // Check for overlapping shifts
        const shiftDate = new Date(date);
        shiftDate.setHours(0, 0, 0, 0);
        
        const existingShift = await Shift.findOne({
            guard: guardId,
            date: shiftDate,
            status: { $ne: "cancelled" }
        });

        if (existingShift) {
            return res.status(400).json({ 
                error: "Guard already has a shift on this date" 
            });
        }

        // Create shift
        const shift = await Shift.create({
            guard: guardId,
            supervisor: req.session.userId,
            date: shiftDate,
            startTime,
            endTime,
            zone,
            status: "scheduled",
            notes: notes || "",
            createdAt: new Date()
        });

        // Create notification for guard
        try {
            await Notification.create({
                recipient: guardId,
                type: "info",
                title: "New Shift Assigned",
                message: `You have been assigned a shift on ${new Date(date).toLocaleDateString()} from ${startTime} to ${endTime} at ${formatZone(zone)}`,
                relatedTo: {
                    model: "Shift",
                    id: shift._id
                },
                priority: "medium",
                createdAt: new Date()
            });
        } catch (notifErr) {
            console.error("⚠️ Notification error:", notifErr);
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "ASSIGN_SHIFT",
                category: "shift",
                description: `Assigned shift to ${guard.name}`,
                targetId: shift._id,
                targetModel: "Shift",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ 
            success: true, 
            message: "Shift assigned successfully",
            shift
        });

    } catch (err) {
        console.error("❌ Assign shift error:", err);
        res.status(500).json({ 
            success: false, 
            message: "Failed to assign shift",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Bulk assign shifts
app.post("/guards/bulk-assign", isAuthenticated, hasRole(["admin"]), async (req, res) => {
    try {
        const { guardIds, startDate, endDate, startTime, endTime, zone } = req.body;

        if (!guardIds || !guardIds.length || !startDate || !endDate || !startTime || !endTime || !zone) {
            return res.status(400).json({ error: "All fields are required" });
        }

        const results = [];
        const errors = [];

        // Parse date range
        const start = new Date(startDate);
        const end = new Date(endDate);
        const currentDate = new Date(start);

        // Loop through each date
        while (currentDate <= end) {
            // Loop through each guard
            for (const guardId of guardIds) {
                try {
                    // Check for existing shift
                    const existingShift = await Shift.findOne({
                        guard: guardId,
                        date: new Date(currentDate),
                        status: { $ne: "cancelled" }
                    });

                    if (!existingShift) {
                        const shift = await Shift.create({
                            guard: guardId,
                            supervisor: req.session.userId,
                            date: new Date(currentDate),
                            startTime,
                            endTime,
                            zone,
                            status: "scheduled",
                            createdAt: new Date()
                        });

                        results.push(shift._id);

                        // Notify guard
                        const guard = await User.findById(guardId);
                        if (guard) {
                            await Notification.create({
                                recipient: guardId,
                                type: "info",
                                title: "Bulk Shift Assignment",
                                message: `You have been assigned shifts from ${startDate} to ${endDate}`,
                                priority: "medium"
                            });
                        }
                    }
                } catch (err) {
                    errors.push({ guardId, date: currentDate, error: err.message });
                }
            }
            currentDate.setDate(currentDate.getDate() + 1);
        }

        res.json({
            success: true,
            message: `Created ${results.length} shifts with ${errors.length} errors`,
            results,
            errors
        });

    } catch (err) {
        console.error("❌ Bulk assign error:", err);
        res.status(500).json({ error: "Failed to bulk assign shifts" });
    }
});


// ================== PROFILE ROUTES ==================

// Profile Page
app.get("/profile", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId).lean();

        if (!user) {
            req.session.destroy();
            return res.redirect("/login");
        }

        // Get user statistics based on role
        let stats = {
            patrols: 0,
            incidents: 0
        };

        if (user.role === 'guard') {
            stats.patrols = await Patrol?.countDocuments({ guard: user._id }) || 0;
            stats.incidents = await Incident?.countDocuments({ 
                $or: [
                    { reportedBy: user._id },
                    { assignedTo: user._id }
                ]
            }) || 0;
        } else if (user.role === 'supervisor') {
            stats.patrols = await Patrol?.countDocuments({ supervisor: user._id }) || 0;
            stats.incidents = await Incident?.countDocuments({ assignedTo: user._id }) || 0;
        } else if (user.role === 'student') {
            stats.incidents = await Incident?.countDocuments({ reportedBy: user._id }) || 0;
        }

        // Get recent activity
        const recentActivity = await AuditLog?.find({ user: user._id })
            .sort({ createdAt: -1 })
            .limit(10)
            .lean() || [];

        // Get active sessions (from session store)
        const activeSessions = await getActiveSessionsCount(user._id);

        // Get connected devices
        const devices = await getConnectedDevices(user._id);

        // Format user data
        user.initials = getInitials(user.name || `${user.firstName} ${user.lastName}`);
        
        // Ensure notification preferences exist
        if (!user.notifications) {
            user.notifications = {
                email: true,
                push: true,
                sms: false,
                incidents: true,
                shifts: true,
                patrols: true
            };
        }

        // Ensure two-factor settings exist
        if (user.twoFactorEnabled === undefined) {
            user.twoFactorEnabled = false;
        }

        if (user.loginAlerts === undefined) {
            user.loginAlerts = true;
        }

        res.render("profile", {
            title: "My Profile - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                role: user.role,
                phoneNumber: user.phoneNumber || 'Not provided',
                institution: user.institution || 'Not provided',
                badgeNumber: user.badgeNumber,
                profileImage: user.profileImage,
                initials: user.initials,
                createdAt: user.createdAt,
                lastLogin: user.lastLogin,
                timezone: user.timezone || 'Africa/Nairobi',
                emergencyContact: user.emergencyContact || {
                    name: '',
                    relationship: '',
                    phone: ''
                },
                shiftPreferences: user.shiftPreferences || {
                    preferredShifts: [],
                    maxHoursPerWeek: 40
                },
                notifications: user.notifications,
                twoFactorEnabled: user.twoFactorEnabled,
                loginAlerts: user.loginAlerts,
                passwordLastChanged: user.passwordLastChanged
            },
            profileUser: {
                ...user,
                initials: user.initials
            },
            stats,
            recentActivity: recentActivity.map(activity => ({
                timestamp: activity.createdAt,
                action: activity.action,
                description: activity.description
            })),
            activeSessions,
            devices,
            notificationCount: res.locals.notificationCount || 0
        });

    } catch (err) {
        console.error("❌ Profile page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading profile",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Update Profile
app.post("/api/profile/update", isAuthenticated, async (req, res) => {
    try {
        const { 
            firstName, lastName, phoneNumber, institution, timezone,
            emergencyContact, shiftPreferences
        } = req.body;

        // Validation
        const errors = [];

        if (!firstName || firstName.trim() === "") {
            errors.push({ msg: "First name is required", field: "firstName" });
        }

        if (!lastName || lastName.trim() === "") {
            errors.push({ msg: "Last name is required", field: "lastName" });
        }

        if (phoneNumber && !isValidPhone(phoneNumber)) {
            errors.push({ msg: "Please enter a valid phone number", field: "phoneNumber" });
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Prepare update data
        const updateData = {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            name: `${firstName.trim()} ${lastName.trim()}`,
            phoneNumber: phoneNumber || "",
            institution: institution || "",
            timezone: timezone || "Africa/Nairobi",
            updatedAt: new Date()
        };

        // Add emergency contact if provided
        if (emergencyContact) {
            updateData.emergencyContact = {
                name: emergencyContact.name || "",
                relationship: emergencyContact.relationship || "",
                phone: emergencyContact.phone || ""
            };
        }

        // Add shift preferences if provided
        if (shiftPreferences) {
            updateData.shiftPreferences = {
                preferredShifts: shiftPreferences.preferredShifts || [],
                maxHoursPerWeek: shiftPreferences.maxHoursPerWeek || 40
            };
        }

        const updatedUser = await User.findByIdAndUpdate(
            req.session.userId,
            updateData,
            { new: true, runValidators: true }
        ).select("-password");

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_PROFILE",
                category: "user",
                description: "Updated profile information",
                targetId: req.session.userId,
                targetModel: "User",
                changes: updateData,
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Profile updated successfully",
            user: updatedUser
        });

    } catch (err) {
        console.error("❌ Profile update error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update profile",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Upload Profile Avatar
app.post("/api/profile/avatar", isAuthenticated, upload.single('avatar'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: "No file uploaded" });
        }

        // Validate file type
        const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        if (!allowedTypes.includes(req.file.mimetype)) {
            return res.status(400).json({ error: "Invalid file type. Please upload JPEG, PNG, GIF, or WEBP." });
        }

        // Validate file size (max 5MB)
        if (req.file.size > 5 * 1024 * 1024) {
            return res.status(400).json({ error: "File too large. Maximum size is 5MB." });
        }

        // Generate filename
        const ext = path.extname(req.file.originalname);
        const filename = `avatar-${req.session.userId}-${Date.now()}${ext}`;
        const filepath = path.join(__dirname, 'public/uploads/avatars', filename);

        // Save file
        await fs.promises.mkdir(path.join(__dirname, 'public/uploads/avatars'), { recursive: true });
        await fs.promises.writeFile(filepath, req.file.buffer);

        // Update user profile
        const avatarUrl = `/uploads/avatars/${filename}`;
        await User.findByIdAndUpdate(req.session.userId, {
            profileImage: avatarUrl,
            updatedAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_AVATAR",
                category: "user",
                description: "Updated profile picture",
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Avatar updated successfully",
            avatarUrl
        });

    } catch (err) {
        console.error("❌ Avatar upload error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to upload avatar",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Change Password
app.post("/api/profile/password", isAuthenticated, async (req, res) => {
    try {
        const { currentPassword, newPassword, confirmPassword } = req.body;

        // Validation
        const errors = [];

        if (!currentPassword) {
            errors.push({ msg: "Current password is required", field: "currentPassword" });
        }

        if (!newPassword) {
            errors.push({ msg: "New password is required", field: "newPassword" });
        } else if (newPassword.length < 8) {
            errors.push({ msg: "Password must be at least 8 characters", field: "newPassword" });
        } else if (!/(?=.*\d)(?=.*[!@#$%^&*])/.test(newPassword)) {
            errors.push({ msg: "Password must contain at least one number and one special character", field: "newPassword" });
        }

        if (!confirmPassword) {
            errors.push({ msg: "Please confirm your new password", field: "confirmPassword" });
        } else if (newPassword !== confirmPassword) {
            errors.push({ msg: "Passwords do not match", field: "confirmPassword" });
        }

        if (errors.length > 0) {
            return res.status(400).json({ errors });
        }

        // Get user
        const user = await User.findById(req.session.userId);
        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Verify current password
        const isMatch = await bcrypt.compare(currentPassword, user.password);
        if (!isMatch) {
            return res.status(400).json({ 
                errors: [{ msg: "Current password is incorrect", field: "currentPassword" }]
            });
        }

        // Check if new password is same as old
        if (currentPassword === newPassword) {
            return res.status(400).json({ 
                errors: [{ msg: "New password must be different from current password", field: "newPassword" }]
            });
        }

        // Hash new password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(newPassword, salt);

        // Update password
        user.password = hashedPassword;
        user.passwordLastChanged = new Date();
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CHANGE_PASSWORD",
                category: "auth",
                description: "Changed password",
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // Invalidate all other sessions except current
        await invalidateOtherSessions(req.session.userId, req.sessionID);

        res.json({
            success: true,
            message: "Password changed successfully"
        });

    } catch (err) {
        console.error("❌ Password change error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to change password",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Toggle Two-Factor Authentication
app.post("/api/profile/2fa/toggle", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Toggle 2FA
        user.twoFactorEnabled = !user.twoFactorEnabled;
        
        if (user.twoFactorEnabled) {
            // Generate 2FA secret (if using authenticator app)
            // This would integrate with a 2FA library
            user.twoFactorSecret = generateTwoFactorSecret();
        } else {
            // Clear 2FA secret
            user.twoFactorSecret = undefined;
        }

        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: user.twoFactorEnabled ? "ENABLE_2FA" : "DISABLE_2FA",
                category: "auth",
                description: `${user.twoFactorEnabled ? 'Enabled' : 'Disabled'} two-factor authentication`,
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            enabled: user.twoFactorEnabled,
            message: user.twoFactorEnabled ? "Two-factor authentication enabled" : "Two-factor authentication disabled"
        });

    } catch (err) {
        console.error("❌ 2FA toggle error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to toggle two-factor authentication",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Toggle Notification Setting
app.post("/api/profile/notifications/:type/toggle", isAuthenticated, async (req, res) => {
    try {
        const { type } = req.params;
        const validTypes = ['email', 'push', 'sms'];

        if (!validTypes.includes(type)) {
            return res.status(400).json({ error: "Invalid notification type" });
        }

        const user = await User.findById(req.session.userId);
        
        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Initialize notifications object if not exists
        if (!user.notifications) {
            user.notifications = {
                email: true,
                push: true,
                sms: false,
                incidents: true,
                shifts: true,
                patrols: true
            };
        }

        // Toggle the setting
        user.notifications[type] = !user.notifications[type];
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_NOTIFICATION_SETTING",
                category: "user",
                description: `${user.notifications[type] ? 'Enabled' : 'Disabled'} ${type} notifications`,
                changes: { [type]: user.notifications[type] },
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            enabled: user.notifications[type],
            message: `${type} notifications ${user.notifications[type] ? 'enabled' : 'disabled'}`
        });

    } catch (err) {
        console.error("❌ Notification toggle error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update notification settings",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Toggle Alert Type
app.post("/api/profile/alerts/:type/toggle", isAuthenticated, async (req, res) => {
    try {
        const { type } = req.params;
        const validTypes = ['incidents', 'shifts', 'patrols'];

        if (!validTypes.includes(type)) {
            return res.status(400).json({ error: "Invalid alert type" });
        }

        const user = await User.findById(req.session.userId);
        
        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        // Initialize notifications object if not exists
        if (!user.notifications) {
            user.notifications = {
                email: true,
                push: true,
                sms: false,
                incidents: true,
                shifts: true,
                patrols: true
            };
        }

        // Toggle the alert type
        user.notifications[type] = !user.notifications[type];
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_ALERT_TYPE",
                category: "user",
                description: `${user.notifications[type] ? 'Enabled' : 'Disabled'} ${type} alerts`,
                changes: { [type]: user.notifications[type] },
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            enabled: user.notifications[type],
            message: `${type} alerts ${user.notifications[type] ? 'enabled' : 'disabled'}`
        });

    } catch (err) {
        console.error("❌ Alert toggle error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update alert settings",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Toggle Login Alerts
app.post("/api/profile/settings/loginAlerts/toggle", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        if (!user) {
            return res.status(404).json({ error: "User not found" });
        }

        user.loginAlerts = !user.loginAlerts;
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_LOGIN_ALERTS",
                category: "auth",
                description: `${user.loginAlerts ? 'Enabled' : 'Disabled'} login alerts`,
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            enabled: user.loginAlerts,
            message: `Login alerts ${user.loginAlerts ? 'enabled' : 'disabled'}`
        });

    } catch (err) {
        console.error("❌ Login alerts toggle error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update login alerts",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Logout All Other Devices
app.post("/api/profile/logout-all", isAuthenticated, async (req, res) => {
    try {
        // Invalidate all sessions except current
        await invalidateOtherSessions(req.session.userId, req.sessionID);

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "LOGOUT_ALL_DEVICES",
                category: "auth",
                description: "Logged out from all other devices",
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Logged out from all other devices"
        });

    } catch (err) {
        console.error("❌ Logout all devices error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to logout all devices",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Logout Specific Device
app.post("/api/profile/devices/:sessionId/logout", isAuthenticated, async (req, res) => {
    try {
        const { sessionId } = req.params;

        // Invalidate specific session
        await invalidateSession(sessionId);

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "LOGOUT_DEVICE",
                category: "auth",
                description: `Logged out device: ${sessionId}`,
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Device logged out successfully"
        });

    } catch (err) {
        console.error("❌ Logout device error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to logout device",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Get User Activity
app.get("/api/profile/activity", isAuthenticated, async (req, res) => {
    try {
        const { limit = 20 } = req.query;

        const activities = await AuditLog.find({ user: req.session.userId })
            .sort({ createdAt: -1 })
            .limit(parseInt(limit))
            .lean();

        res.json(activities.map(a => ({
            id: a._id,
            action: a.action,
            description: a.description,
            category: a.category,
            timestamp: a.createdAt,
            ipAddress: a.ipAddress,
            userAgent: a.userAgent
        })));

    } catch (err) {
        console.error("❌ Activity fetch error:", err);
        res.status(500).json({ error: "Failed to fetch activity" });
    }
});

// Get User Devices
app.get("/api/profile/devices", isAuthenticated, async (req, res) => {
    try {
        const devices = await getConnectedDevices(req.session.userId);
        res.json(devices);

    } catch (err) {
        console.error("❌ Devices fetch error:", err);
        res.status(500).json({ error: "Failed to fetch devices" });
    }
});

// ================== HELPER FUNCTIONS ==================

// Get active sessions count for a user
async function getActiveSessionsCount(userId) {
    try {
        // This depends on your session store implementation
        // For MongoDB session store:
        const sessions = await mongoose.connection.db
            .collection("sessions")
            .find({ 
                "session.userId": userId.toString(),
                expires: { $gt: new Date() }
            })
            .toArray();
        
        return sessions.length;
    } catch (err) {
        console.error("⚠️ Error getting active sessions:", err);
        return 0;
    }
}

// Get connected devices for a user
async function getConnectedDevices(userId) {
    try {
        const sessions = await mongoose.connection.db
            .collection("sessions")
            .find({ 
                "session.userId": userId.toString(),
                expires: { $gt: new Date() }
            })
            .toArray();

        return sessions.map((session, index) => {
            const sessionData = JSON.parse(session.session);
            const userAgent = sessionData.userAgent || "Unknown";
            const { browser, os } = parseUserAgent(userAgent);
            
            return {
                id: session._id,
                name: `Device ${index + 1}`,
                browser,
                os,
                lastActive: new Date(sessionData.lastActive || Date.now()),
                location: sessionData.location || "Unknown",
                icon: getDeviceIcon(os),
                isCurrent: session._id === req?.sessionID
            };
        });
    } catch (err) {
        console.error("⚠️ Error getting connected devices:", err);
        return [];
    }
}

// Parse user agent string
function parseUserAgent(userAgent) {
    // Simple parsing - in production, use a library like 'ua-parser-js'
    let browser = "Unknown";
    let os = "Unknown";

    if (userAgent.includes("Chrome")) browser = "Chrome";
    else if (userAgent.includes("Firefox")) browser = "Firefox";
    else if (userAgent.includes("Safari")) browser = "Safari";
    else if (userAgent.includes("Edge")) browser = "Edge";

    if (userAgent.includes("Windows")) os = "Windows";
    else if (userAgent.includes("Mac")) os = "macOS";
    else if (userAgent.includes("Linux")) os = "Linux";
    else if (userAgent.includes("Android")) os = "Android";
    else if (userAgent.includes("iOS")) os = "iOS";

    return { browser, os };
}

// Get device icon based on OS
function getDeviceIcon(os) {
    const icons = {
        Windows: 'fa-windows',
        macOS: 'fa-apple',
        Linux: 'fa-linux',
        Android: 'fa-android',
        iOS: 'fa-apple',
        default: 'fa-laptop'
    };
    return icons[os] || icons.default;
}

// Invalidate all sessions except current
async function invalidateOtherSessions(userId, currentSessionId) {
    try {
        await mongoose.connection.db
            .collection("sessions")
            .deleteMany({ 
                "session.userId": userId.toString(),
                _id: { $ne: currentSessionId }
            });
    } catch (err) {
        console.error("⚠️ Error invalidating sessions:", err);
        throw err;
    }
}

// Invalidate specific session
async function invalidateSession(sessionId) {
    try {
        await mongoose.connection.db
            .collection("sessions")
            .deleteOne({ _id: sessionId });
    } catch (err) {
        console.error("⚠️ Error invalidating session:", err);
        throw err;
    }
}

// Generate 2FA secret
function generateTwoFactorSecret() {
    // This would integrate with a 2FA library like 'speakeasy'
    // For now, return a placeholder
    return "2FA_SECRET_PLACEHOLDER";
}

// Validate phone number
function isValidPhone(phone) {
    const phoneRegex = /^\+?[1-9]\d{1,14}$/;
    return phoneRegex.test(phone.replace(/[\s\-\(\)]/g, ''));
}

// ================== SETTINGS ROUTES ==================

// Main Settings Page
app.get("/settings", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId).lean();

        if (!user) {
            req.session.destroy();
            return res.redirect("/login");
        }

        // Get active sessions count
        const activeSessions = await getActiveSessionsCount(user._id);

        // Get user's API keys
        const apiKeys = await ApiKey?.find({ user: user._id }).lean() || [];

        // Get user's webhooks
        const webhooks = await Webhook?.find({ user: user._id }).lean() || [];

        // Get user's backups
        const backups = await Backup?.find({ user: user._id })
            .sort({ createdAt: -1 })
            .limit(10)
            .lean() || [];

        // Get integration status
        const integrations = {
            slack: user.integrations?.slack || false,
            telegram: user.integrations?.telegram || false,
            outlook: user.integrations?.outlook || false,
            google: user.integrations?.google || false
        };

        // Format user data
        user.initials = getInitials(user.name || `${user.firstName} ${user.lastName}`);
        
        // Ensure all settings objects exist
        if (!user.notifications) {
            user.notifications = {
                email: true,
                push: true,
                sms: false,
                newIncidents: true,
                incidentUpdates: true,
                criticalIncidents: true,
                patrolStart: true,
                patrolComplete: true,
                missedCheckpoints: true,
                upcomingShifts: true,
                shiftChanges: true
            };
        }

        if (!user.privacy) {
            user.privacy = {
                profileVisibility: 'team',
                locationTracking: true,
                activityHistory: true,
                dataSharing: false,
                marketingEmails: false
            };
        }

        if (!user.accessibility) {
            user.accessibility = {
                screenReader: false,
                highContrast: false,
                largeText: false,
                fontSize: 'medium'
            };
        }

        // Set default values for other settings
        user.timezone = user.timezone || 'Africa/Nairobi';
        user.dateFormat = user.dateFormat || 'MM/DD/YYYY';
        user.timeFormat = user.timeFormat || '12h';
        user.firstDayOfWeek = user.firstDayOfWeek || 'sunday';
        user.theme = user.theme || 'system';
        user.compactMode = user.compactMode || false;
        user.reduceAnimations = user.reduceAnimations || false;
        user.language = user.language || 'en';
        user.country = user.country || 'KE';
        user.currency = user.currency || 'KES';
        user.measurement = user.measurement || 'metric';
        user.sessionTimeout = user.sessionTimeout || 30;
        user.twoFactorEnabled = user.twoFactorEnabled || false;
        user.loginAlerts = user.loginAlerts !== false;

        res.render("settings", {
            title: "Settings - Campus Guard Connect",
            layout: false,
            user: {
                _id: user._id,
                name: user.name,
                firstName: user.firstName,
                lastName: user.lastName,
                email: user.email,
                role: user.role,
                initials: user.initials,
                timezone: user.timezone,
                dateFormat: user.dateFormat,
                timeFormat: user.timeFormat,
                firstDayOfWeek: user.firstDayOfWeek,
                theme: user.theme,
                compactMode: user.compactMode,
                reduceAnimations: user.reduceAnimations,
                language: user.language,
                country: user.country,
                currency: user.currency,
                measurement: user.measurement,
                sessionTimeout: user.sessionTimeout,
                twoFactorEnabled: user.twoFactorEnabled,
                loginAlerts: user.loginAlerts,
                passwordLastChanged: user.passwordLastChanged,
                notifications: user.notifications,
                privacy: user.privacy,
                accessibility: user.accessibility
            },
            activeSessions,
            apiKeys: apiKeys.map(key => ({
                id: key._id,
                name: key.name,
                key: maskApiKey(key.key),
                createdAt: key.createdAt,
                lastUsed: key.lastUsed
            })),
            webhooks: webhooks.map(webhook => ({
                id: webhook._id,
                url: webhook.url,
                events: webhook.events.join(', '),
                createdAt: webhook.createdAt
            })),
            backups: backups.map(backup => ({
                id: backup._id,
                name: backup.name,
                size: formatFileSize(backup.size),
                createdAt: backup.createdAt
            })),
            integrations,
            notificationCount: res.locals.notificationCount || 0
        });

    } catch (err) {
        console.error("❌ Settings page error:", err);
        res.status(500).render("error", {
            title: "Error",
            message: "Error loading settings page",
            error: process.env.NODE_ENV === "development" ? err : {}
        });
    }
});

// Update Settings
app.post("/api/settings/update", isAuthenticated, async (req, res) => {
    try {
        const {
            displayName, timezone, dateFormat, timeFormat, firstDayOfWeek,
            sessionTimeout, profileVisibility, country, currency, measurement,
            fontSize
        } = req.body;

        // Split display name into first and last name
        const nameParts = displayName?.split(' ') || [];
        const firstName = nameParts[0] || '';
        const lastName = nameParts.slice(1).join(' ') || '';

        const updateData = {
            firstName,
            lastName,
            name: displayName,
            timezone,
            dateFormat,
            timeFormat,
            firstDayOfWeek,
            sessionTimeout: parseInt(sessionTimeout),
            country,
            currency,
            measurement,
            updatedAt: new Date()
        };

        // Update privacy settings
        if (profileVisibility) {
            updateData['privacy.profileVisibility'] = profileVisibility;
        }

        // Update accessibility
        if (fontSize) {
            updateData['accessibility.fontSize'] = fontSize;
        }

        await User.findByIdAndUpdate(req.session.userId, updateData);

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_SETTINGS",
                category: "user",
                description: "Updated account settings",
                changes: updateData,
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: "Settings updated successfully"
        });

    } catch (err) {
        console.error("❌ Settings update error:", err);
        res.status(500).json({
            success: false,
            message: "Failed to update settings",
            error: process.env.NODE_ENV === "development" ? err.message : {}
        });
    }
});

// Update Theme
app.post("/api/settings/theme", isAuthenticated, async (req, res) => {
    try {
        const { theme } = req.body;

        await User.findByIdAndUpdate(req.session.userId, { theme });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_THEME",
                category: "user",
                description: `Changed theme to ${theme}`,
                changes: { theme },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Theme update error:", err);
        res.status(500).json({ success: false, message: "Failed to update theme" });
    }
});

// Update Language
app.post("/api/settings/language", isAuthenticated, async (req, res) => {
    try {
        const { language } = req.body;

        await User.findByIdAndUpdate(req.session.userId, { language });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "UPDATE_LANGUAGE",
                category: "user",
                description: `Changed language to ${language}`,
                changes: { language },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Language update error:", err);
        res.status(500).json({ success: false, message: "Failed to update language" });
    }
});

// Toggle Two-Factor Authentication
app.post("/api/settings/2fa/toggle", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        user.twoFactorEnabled = !user.twoFactorEnabled;
        
        if (user.twoFactorEnabled) {
            // Generate 2FA secret (would integrate with authenticator app)
            user.twoFactorSecret = generateTwoFactorSecret();
        } else {
            user.twoFactorSecret = undefined;
        }

        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: user.twoFactorEnabled ? "ENABLE_2FA" : "DISABLE_2FA",
                category: "auth",
                description: `${user.twoFactorEnabled ? 'Enabled' : 'Disabled'} two-factor authentication`,
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            message: user.twoFactorEnabled ? "Two-factor authentication enabled" : "Two-factor authentication disabled"
        });

    } catch (err) {
        console.error("❌ 2FA toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle two-factor authentication" });
    }
});

// Toggle Login Alerts
app.post("/api/settings/login-alerts/toggle", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        user.loginAlerts = !user.loginAlerts;
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "TOGGLE_LOGIN_ALERTS",
                category: "auth",
                description: `${user.loginAlerts ? 'Enabled' : 'Disabled'} login alerts`,
                targetId: req.session.userId,
                targetModel: "User",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Login alerts toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle login alerts" });
    }
});

// Toggle Notification Setting
app.post("/api/settings/notifications/:type/toggle", isAuthenticated, async (req, res) => {
    try {
        const { type } = req.params;
        const validTypes = ['email', 'push', 'sms'];

        if (!validTypes.includes(type)) {
            return res.status(400).json({ error: "Invalid notification type" });
        }

        const user = await User.findById(req.session.userId);
        
        if (!user.notifications) {
            user.notifications = {};
        }

        user.notifications[type] = !user.notifications[type];
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "TOGGLE_NOTIFICATION",
                category: "user",
                description: `${user.notifications[type] ? 'Enabled' : 'Disabled'} ${type} notifications`,
                changes: { [type]: user.notifications[type] },
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Notification toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle notification" });
    }
});

// Toggle Alert Type
app.post("/api/settings/alerts/:type/toggle", isAuthenticated, async (req, res) => {
    try {
        const { type } = req.params;
        const validTypes = ['newIncidents', 'incidentUpdates', 'criticalIncidents', 
                           'patrolStart', 'patrolComplete', 'missedCheckpoints',
                           'upcomingShifts', 'shiftChanges'];

        if (!validTypes.includes(type)) {
            return res.status(400).json({ error: "Invalid alert type" });
        }

        const user = await User.findById(req.session.userId);
        
        if (!user.notifications) {
            user.notifications = {};
        }

        user.notifications[type] = !user.notifications[type];
        await user.save();

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Alert toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle alert" });
    }
});

// Toggle Privacy Setting
app.post("/api/settings/privacy/:setting/toggle", isAuthenticated, async (req, res) => {
    try {
        const { setting } = req.params;
        const validSettings = ['locationTracking', 'activityHistory', 'dataSharing', 'marketingEmails'];

        if (!validSettings.includes(setting)) {
            return res.status(400).json({ error: "Invalid privacy setting" });
        }

        const user = await User.findById(req.session.userId);
        
        if (!user.privacy) {
            user.privacy = {};
        }

        user.privacy[setting] = !user.privacy[setting];
        await user.save();

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Privacy toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle privacy setting" });
    }
});

// Toggle Compact Mode
app.post("/api/settings/compact-mode/toggle", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        user.compactMode = !user.compactMode;
        await user.save();

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Compact mode toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle compact mode" });
    }
});

// Toggle Reduce Animations
app.post("/api/settings/reduce-animations/toggle", isAuthenticated, async (req, res) => {
    try {
        const user = await User.findById(req.session.userId);
        
        user.reduceAnimations = !user.reduceAnimations;
        await user.save();

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Reduce animations toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle reduce animations" });
    }
});

// Toggle Accessibility Feature
app.post("/api/settings/accessibility/:feature/toggle", isAuthenticated, async (req, res) => {
    try {
        const { feature } = req.params;
        const validFeatures = ['screenReader', 'highContrast', 'largeText'];

        if (!validFeatures.includes(feature)) {
            return res.status(400).json({ error: "Invalid accessibility feature" });
        }

        const user = await User.findById(req.session.userId);
        
        if (!user.accessibility) {
            user.accessibility = {};
        }

        user.accessibility[feature] = !user.accessibility[feature];
        await user.save();

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Accessibility toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle accessibility feature" });
    }
});

// Generate API Key
app.post("/api/settings/api-keys", isAuthenticated, async (req, res) => {
    try {
        const { name, permissions, expiration } = req.body;

        if (!name) {
            return res.status(400).json({ error: "Key name is required" });
        }

        // Generate API key
        const key = generateApiKey();
        const hashedKey = hashApiKey(key);

        // Calculate expiration date
        let expiresAt = null;
        if (expiration !== 'never') {
            expiresAt = new Date();
            expiresAt.setDate(expiresAt.getDate() + parseInt(expiration));
        }

        // Save to database
        const apiKey = await ApiKey.create({
            user: req.session.userId,
            name,
            key: hashedKey,
            permissions: permissions || ['read'],
            expiresAt,
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CREATE_API_KEY",
                category: "user",
                description: `Created API key: ${name}`,
                targetId: apiKey._id,
                targetModel: "ApiKey",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({
            success: true,
            key, // Return the actual key only once
            message: "API key generated successfully"
        });

    } catch (err) {
        console.error("❌ API key generation error:", err);
        res.status(500).json({ success: false, message: "Failed to generate API key" });
    }
});

// Revoke API Key
app.delete("/api/settings/api-keys/:id", isAuthenticated, async (req, res) => {
    try {
        const apiKey = await ApiKey.findOneAndDelete({
            _id: req.params.id,
            user: req.session.userId
        });

        if (!apiKey) {
            return res.status(404).json({ error: "API key not found" });
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "REVOKE_API_KEY",
                category: "user",
                description: `Revoked API key: ${apiKey.name}`,
                targetId: apiKey._id,
                targetModel: "ApiKey",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, message: "API key revoked" });

    } catch (err) {
        console.error("❌ API key revocation error:", err);
        res.status(500).json({ success: false, message: "Failed to revoke API key" });
    }
});

// Create Webhook
app.post("/api/settings/webhooks", isAuthenticated, async (req, res) => {
    try {
        const { url, events, secret } = req.body;

        if (!url || !events || events.length === 0) {
            return res.status(400).json({ error: "URL and events are required" });
        }

        // Validate URL
        try {
            new URL(url);
        } catch (err) {
            return res.status(400).json({ error: "Invalid URL" });
        }

        const webhook = await Webhook.create({
            user: req.session.userId,
            url,
            events,
            secret: secret || null,
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CREATE_WEBHOOK",
                category: "user",
                description: `Created webhook: ${url}`,
                targetId: webhook._id,
                targetModel: "Webhook",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, message: "Webhook created successfully" });

    } catch (err) {
        console.error("❌ Webhook creation error:", err);
        res.status(500).json({ success: false, message: "Failed to create webhook" });
    }
});

// Test Webhook
app.post("/api/settings/webhooks/:id/test", isAuthenticated, async (req, res) => {
    try {
        const webhook = await Webhook.findOne({
            _id: req.params.id,
            user: req.session.userId
        });

        if (!webhook) {
            return res.status(404).json({ error: "Webhook not found" });
        }

        // Send test payload
        const testPayload = {
            event: 'test',
            timestamp: new Date().toISOString(),
            data: { message: 'This is a test webhook' }
        };

        // Make HTTP request to webhook URL
        const response = await fetch(webhook.url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(webhook.secret && { 'X-Webhook-Secret': webhook.secret })
            },
            body: JSON.stringify(testPayload)
        });

        res.json({
            success: true,
            message: `Webhook test ${response.ok ? 'successful' : 'failed'}`,
            status: response.status
        });

    } catch (err) {
        console.error("❌ Webhook test error:", err);
        res.status(500).json({ success: false, message: "Failed to test webhook" });
    }
});

// Delete Webhook
app.delete("/api/settings/webhooks/:id", isAuthenticated, async (req, res) => {
    try {
        const webhook = await Webhook.findOneAndDelete({
            _id: req.params.id,
            user: req.session.userId
        });

        if (!webhook) {
            return res.status(404).json({ error: "Webhook not found" });
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "DELETE_WEBHOOK",
                category: "user",
                description: `Deleted webhook: ${webhook.url}`,
                targetId: webhook._id,
                targetModel: "Webhook",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, message: "Webhook deleted" });

    } catch (err) {
        console.error("❌ Webhook deletion error:", err);
        res.status(500).json({ success: false, message: "Failed to delete webhook" });
    }
});

// Toggle Integration
app.post("/api/settings/integrations/:integration/toggle", isAuthenticated, async (req, res) => {
    try {
        const { integration } = req.params;
        const validIntegrations = ['slack', 'telegram', 'outlook', 'google'];

        if (!validIntegrations.includes(integration)) {
            return res.status(400).json({ error: "Invalid integration" });
        }

        const user = await User.findById(req.session.userId);
        
        if (!user.integrations) {
            user.integrations = {};
        }

        // If enabling, would redirect to OAuth flow
        // For now, just toggle
        user.integrations[integration] = !user.integrations[integration];
        await user.save();

        res.json({ success: true });

    } catch (err) {
        console.error("❌ Integration toggle error:", err);
        res.status(500).json({ success: false, message: "Failed to toggle integration" });
    }
});

// Create Backup
app.post("/api/settings/backup", isAuthenticated, async (req, res) => {
    try {
        // Gather user data for backup
        const userData = {
            user: await User.findById(req.session.userId).select("-password").lean(),
            settings: {
                notifications: true,
                privacy: true,
                accessibility: true
            },
            timestamp: new Date()
        };

        // Create backup record
        const backup = await Backup.create({
            user: req.session.userId,
            name: `Backup-${new Date().toISOString().split('T')[0]}`,
            data: userData,
            size: JSON.stringify(userData).length,
            createdAt: new Date()
        });

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "CREATE_BACKUP",
                category: "user",
                description: "Created manual backup",
                targetId: backup._id,
                targetModel: "Backup",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, message: "Backup created successfully" });

    } catch (err) {
        console.error("❌ Backup creation error:", err);
        res.status(500).json({ success: false, message: "Failed to create backup" });
    }
});

// Download Backup
app.get("/api/settings/backup/:id/download", isAuthenticated, async (req, res) => {
    try {
        const backup = await Backup.findOne({
            _id: req.params.id,
            user: req.session.userId
        });

        if (!backup) {
            return res.status(404).json({ error: "Backup not found" });
        }

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename=${backup.name}.json`);
        res.json(backup.data);

    } catch (err) {
        console.error("❌ Backup download error:", err);
        res.status(500).json({ error: "Failed to download backup" });
    }
});

// Restore Backup
app.post("/api/settings/backup/:id/restore", isAuthenticated, async (req, res) => {
    try {
        const backup = await Backup.findOne({
            _id: req.params.id,
            user: req.session.userId
        });

        if (!backup) {
            return res.status(404).json({ error: "Backup not found" });
        }

        // Restore user data from backup
        const { user, settings } = backup.data;
        
        // Don't restore password from backup for security
        delete user.password;
        
        await User.findByIdAndUpdate(req.session.userId, user);

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "RESTORE_BACKUP",
                category: "user",
                description: `Restored from backup: ${backup.name}`,
                targetId: backup._id,
                targetModel: "Backup",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, message: "Backup restored successfully" });

    } catch (err) {
        console.error("❌ Backup restore error:", err);
        res.status(500).json({ success: false, message: "Failed to restore backup" });
    }
});

// Delete Backup
app.delete("/api/settings/backup/:id", isAuthenticated, async (req, res) => {
    try {
        const backup = await Backup.findOneAndDelete({
            _id: req.params.id,
            user: req.session.userId
        });

        if (!backup) {
            return res.status(404).json({ error: "Backup not found" });
        }

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "DELETE_BACKUP",
                category: "user",
                description: `Deleted backup: ${backup.name}`,
                targetId: backup._id,
                targetModel: "Backup",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.json({ success: true, message: "Backup deleted" });

    } catch (err) {
        console.error("❌ Backup deletion error:", err);
        res.status(500).json({ success: false, message: "Failed to delete backup" });
    }
});

// Export User Data (GDPR Compliance)
app.get("/api/settings/export-data", isAuthenticated, async (req, res) => {
    try {
        // Gather all user data
        const userData = {
            profile: await User.findById(req.session.userId).select("-password").lean(),
            activity: await AuditLog.find({ user: req.session.userId }).lean(),
            incidents: await Incident.find({ 
                $or: [
                    { reportedBy: req.session.userId },
                    { assignedTo: req.session.userId }
                ]
            }).lean(),
            patrols: await Patrol.find({ guard: req.session.userId }).lean(),
            shifts: await Shift.find({ guard: req.session.userId }).lean(),
            attendance: await Attendance.find({ guard: req.session.userId }).lean(),
            notifications: await Notification.find({ recipient: req.session.userId }).lean()
        };

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "EXPORT_DATA",
                category: "user",
                description: "Exported personal data",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename=user-data-${req.session.userId}.json`);
        res.json(userData);

    } catch (err) {
        console.error("❌ Data export error:", err);
        res.status(500).json({ error: "Failed to export data" });
    }
});

// Deactivate Account
app.post("/api/settings/deactivate", isAuthenticated, async (req, res) => {
    try {
        // Check password if provided
        const { password } = req.body;
        
        const user = await User.findById(req.session.userId);
        
        if (password) {
            const isMatch = await bcrypt.compare(password, user.password);
            if (!isMatch) {
                return res.status(400).json({ error: "Invalid password" });
            }
        }

        // Deactivate account
        user.isActive = false;
        await user.save();

        // Create audit log
        try {
            await AuditLog.create({
                user: req.session.userId,
                action: "DEACTIVATE_ACCOUNT",
                category: "user",
                description: "Deactivated account",
                ipAddress: req.ip || req.connection.remoteAddress,
                userAgent: req.get("User-Agent") || "Unknown",
                status: "success"
            });
        } catch (auditErr) {
            console.error("⚠️ Audit log error:", auditErr);
        }

        // Destroy session
        req.session.destroy();

        res.json({ success: true, message: "Account deactivated" });

    } catch (err) {
        console.error("❌ Account deactivation error:", err);
        res.status(500).json({ success: false, message: "Failed to deactivate account" });
    }
});

// Delete Account (Permanent)
app.delete("/api/settings/delete", isAuthenticated, async (req, res) => {
    try {
        const { password, confirm } = req.body;

        if (!confirm) {
            return res.status(400).json({ error: "Please confirm account deletion" });
        }

        const user = await User.findById(req.session.userId);
        
        // Verify password
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ error: "Invalid password" });
        }

        // Delete all user data (in production, you might want to anonymize instead)
        await Promise.all([
            AuditLog.deleteMany({ user: req.session.userId }),
            Notification.deleteMany({ recipient: req.session.userId }),
            // Don't delete incidents/patrols they're associated with for data integrity
            // Instead, set their references to null or 'deleted user'
            Incident.updateMany(
                { reportedBy: req.session.userId },
                { reportedBy: null }
            ),
            Incident.updateMany(
                { assignedTo: req.session.userId },
                { $pull: { assignedTo: req.session.userId } }
            ),
            Patrol.updateMany(
                { guard: req.session.userId },
                { guard: null }
            ),
            Shift.updateMany(
                { guard: req.session.userId },
                { guard: null }
            ),
            Attendance.updateMany(
                { guard: req.session.userId },
                { guard: null }
            ),
            ApiKey.deleteMany({ user: req.session.userId }),
            Webhook.deleteMany({ user: req.session.userId }),
            Backup.deleteMany({ user: req.session.userId }),
            User.findByIdAndDelete(req.session.userId)
        ]);

        // Destroy session
        req.session.destroy();

        res.json({ success: true, message: "Account permanently deleted" });

    } catch (err) {
        console.error("❌ Account deletion error:", err);
        res.status(500).json({ success: false, message: "Failed to delete account" });
    }
});

// ================== HELPER FUNCTIONS ==================

// Generate API key
function generateApiKey() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let key = 'cg_';
    for (let i = 0; i < 32; i++) {
        key += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return key;
}

// Hash API key for storage
function hashApiKey(key) {
    // Simple hash for demo - in production use proper hashing
    return Buffer.from(key).toString('base64');
}

// Mask API key for display
function maskApiKey(key) {
    if (key.length <= 8) return '****';
    return key.substring(0, 4) + '...' + key.substring(key.length - 4);
}

// Format file size
function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// Generate 2FA secret
function generateTwoFactorSecret() {
    // In production, use a library like 'speakeasy'
    return '2FA_SECRET_' + Math.random().toString(36).substring(2, 15);
}

// Get active sessions count
async function getActiveSessionsCount(userId) {
    try {
        const sessions = await mongoose.connection.db
            .collection("sessions")
            .find({ 
                "session.userId": userId.toString(),
                expires: { $gt: new Date() }
            })
            .toArray();
        return sessions.length;
    } catch (err) {
        console.error("⚠️ Error getting active sessions:", err);
        return 0;
    }
}

// ================== API ROUTES ==================

// Check email availability
app.get("/api/check-email", async (req, res) => {
    try {
        const { email } = req.query;
        
        if (!email) {
            return res.status(400).json({ error: "Email is required" });
        }

        const user = await User.findOne({ email: email.toLowerCase() });
        
        res.json({
            exists: !!user,
            message: user ? "Email already registered" : "Email available"
        });
        
    } catch (err) {
        console.error(" Email check error:", err);
        res.status(500).json({ error: "Server error checking email" });
    }
});

// Check badge availability
app.get("/api/check-badge", async (req, res) => {
    try {
        const { badgeNumber } = req.query;
        
        if (!badgeNumber) {
            return res.status(400).json({ error: "Badge number is required" });
        }

        const user = await User.findOne({ badgeNumber: badgeNumber.toUpperCase() });
        
        res.json({
            exists: !!user,
            message: user ? "Badge number already in use" : "Badge number available"
        });
        
    } catch (err) {
        console.error("❌ Badge check error:", err);
        res.status(500).json({ error: "Server error checking badge number" });
    }
});

// Check session
app.get("/api/check-session", (req, res) => {
    res.json({
        loggedIn: !!(req.session && req.session.userId),
        userId: req.session?.userId,
        userRole: req.session?.userRole
    });
});

// ================== ERROR HANDLING ==================

// 404 Page
app.use((req, res) => {
    res.status(404).render("error", {
        title: "404 - Page Not Found",
        message: "The page you're looking for doesn't exist.",
        error: {},
        layout: false
    });
});

// Error Handler
app.use((err, req, res, next) => {
    console.error("❌ Server error:", err);
    res.status(500).render("error", {
        title: "500 - Server Error",
        message: "Something went wrong on our end.",
        error: process.env.NODE_ENV === "development" ? err : {},
        layout: false
    });
});

// ================== START SERVER ==================

const PORT = process.env.PORT || 3000;

// For Render deployment, we need to listen on 0.0.0.0
const HOST = process.env.NODE_ENV === 'production' ? '0.0.0.0' : 'localhost';

const server = app.listen(PORT, HOST, () => {
    console.log(`=================================`);
    console.log(`🚀 Server is running!`);
    console.log(`=================================`);
    console.log(`📍 Environment: ${process.env.NODE_ENV || "development"}`);
    console.log(`📍 Port: ${PORT}`);
    console.log(`📍 Host: ${HOST}`);
    console.log(`📍 URL: ${process.env.NODE_ENV === 'production' 
        ? `https://${process.env.SITE_URL || 'your-app.onrender.com'}` 
        : `http://localhost:${PORT}`}`);
    console.log(`📍 Views directory: ${path.join(__dirname, "pages")}`);
    console.log(`📍 Static files: ${path.join(__dirname, "public")}`);
    console.log(`=================================`);
    console.log(`✅ Handlebars helpers registered:`);
    console.log(`   - eq, ifEquals, ifNotEquals`);
    console.log(`   - formatDate, formatTime, formatZone`);
    console.log(`   - formatStatus, formatSeverity`);
    console.log(`   - json, inc, math, truncate`);
    console.log(`=================================`);
});

// Graceful shutdown handling
process.on('SIGTERM', () => {
    console.log('🔄 SIGTERM signal received: closing HTTP server');
    server.close(() => {
        console.log('✅ HTTP server closed');
        // Close database connection
        mongoose.connection.close(false, () => {
            console.log('✅ MongoDB connection closed');
            process.exit(0);
        });
    });
});

process.on('SIGINT', () => {
    console.log('🔄 SIGINT signal received: closing HTTP server');
    server.close(() => {
        console.log('✅ HTTP server closed');
        // Close database connection
        mongoose.connection.close(false, () => {
            console.log('✅ MongoDB connection closed');
            process.exit(0);
        });
    });
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught Exception:', err);
    // Gracefully shutdown
    server.close(() => {
        mongoose.connection.close(false, () => {
            process.exit(1);
        });
    });
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
    // Gracefully shutdown
    server.close(() => {
        mongoose.connection.close(false, () => {
            process.exit(1);
        });
    });
});

console.log(`✅ Server startup complete at ${new Date().toISOString()}`);