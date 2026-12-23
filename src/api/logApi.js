import { db } from '../config/firebase.js';
import { 
  collection, 
  query, 
  where, 
  orderBy, 
  limit, 
  getDocs, 
  startAfter, 
  endBefore,
  Timestamp 
} from 'firebase/firestore';

// Helper function to identify admin actions
const isAdminAction = (action) => {
  return action && action.startsWith('admin_');
};

// Log API functions for retrieving and analyzing activity logs
export const logApi = {
  // Get all activity logs with pagination
  getActivityLogs: async (options = {}) => {
    try {
      const {
        limitCount = 100,
        startAfterDoc = null,
        orderByField = 'createdAt',
        orderDirection = 'desc',
        userId = null,
        action = null,
        level = null,
        startDate = null,
        endDate = null
      } = options;

      let q = query(collection(db, 'activity_logs'));

      // Apply filters
      if (userId) {
        q = query(q, where('userId', '==', userId));
      }

      if (action) {
        q = query(q, where('action', '==', action));
      }

      if (level) {
        q = query(q, where('level', '==', level));
      }

      if (startDate) {
        const startTimestamp = Timestamp.fromDate(new Date(startDate));
        q = query(q, where('createdAt', '>=', startTimestamp));
      }

      if (endDate) {
        const endTimestamp = Timestamp.fromDate(new Date(endDate));
        q = query(q, where('createdAt', '<=', endTimestamp));
      }

      // Apply ordering and pagination
      q = query(q, orderBy(orderByField, orderDirection));

      if (startAfterDoc) {
        q = query(q, startAfter(startAfterDoc));
      }

      q = query(q, limit(limitCount));

      const snapshot = await getDocs(q);
      const logs = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate?.() || new Date(doc.data().createdAt)
      }));

      return {
        logs,
        lastDoc: snapshot.docs[snapshot.docs.length - 1] || null,
        hasMore: snapshot.docs.length === limitCount
      };
    } catch (error) {
      console.error('Error fetching activity logs:', error);
      throw error;
    }
  },

  // Get activity logs by user
  getActivityLogsByUser: async (userId, options = {}) => {
    return logApi.getActivityLogs({
      ...options,
      userId
    });
  },

  // Get activity logs by action type
  getActivityLogsByAction: async (action, options = {}) => {
    return logApi.getActivityLogs({
      ...options,
      action
    });
  },

  // Get activity logs by date range
  getActivityLogsByDateRange: async (startDate, endDate, options = {}) => {
    return logApi.getActivityLogs({
      ...options,
      startDate,
      endDate
    });
  },

  // Get busiest hours of the day
  getBusiestHours: async (options = {}) => {
    try {
      const {
        days = 30,
        startDate = null,
        endDate = null,
        adminUserIds = []
      } = options;

      let start, end;
      
      if (startDate && endDate) {
        start = new Date(startDate);
        end = new Date(endDate);
      } else {
        end = new Date();
        start = new Date();
        start.setDate(start.getDate() - days);
      }

      const logs = await logApi.getActivityLogsByDateRange(start, end, {
        limitCount: 10000 // Get more logs for accurate analysis
      });

      // Group logs by hour
      const hourlyActivity = {};
      const hourlyUsers = {};
      // Only regular users' activity is counted, so percentages use that total
      let counted = 0;
      
      logs.logs.forEach(log => {
        // Skip admin actions and admin users to focus on regular user activity only
        if (isAdminAction(log.action) || adminUserIds.includes(log.userId)) {
          return;
        }
        counted += 1;
        
        const hour = log.createdAt.getHours();
        hourlyActivity[hour] = (hourlyActivity[hour] || 0) + 1;
        
        // Track unique users per hour
        if (!hourlyUsers[hour]) {
          hourlyUsers[hour] = new Set();
        }
        if (log.userId) {
          hourlyUsers[hour].add(log.userId);
        }
      });

      // Convert to array and sort by activity count
      const busiestHours = Object.entries(hourlyActivity)
        .map(([hour, count]) => {
          const hNum = parseInt(hour, 10);
          const ampmHour = (hNum % 12) === 0 ? 12 : (hNum % 12);
          const suffix = hNum < 12 ? 'AM' : 'PM';
          return {
            hour: hNum,
            hourFormatted: `${ampmHour}:00 ${suffix}`,
            count,
            userCount: hourlyUsers[hour] ? hourlyUsers[hour].size : 0,
            percentage: counted ? (count / counted) * 100 : 0
          };
        })
        .sort((a, b) => b.count - a.count);

      return {
        busiestHours,
        totalLogs: counted,
        dateRange: { start, end }
      };
    } catch (error) {
      console.error('Error getting busiest hours:', error);
      throw error;
    }
  },

  // Get busiest days of the week
  getBusiestDays: async (options = {}) => {
    try {
      const {
        weeks = 4,
        startDate = null,
        endDate = null,
        adminUserIds = []
      } = options;

      let start, end;
      
      if (startDate && endDate) {
        start = new Date(startDate);
        end = new Date(endDate);
      } else {
        end = new Date();
        start = new Date();
        start.setDate(start.getDate() - (weeks * 7));
      }

      const logs = await logApi.getActivityLogsByDateRange(start, end, {
        limitCount: 10000
      });

      // Group logs by specific dates
      const dailyActivity = {};
      const dailyUsers = {};
      const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      let counted = 0;
      
      logs.logs.forEach(log => {
        // Skip admin actions and admin users to focus on regular user activity only
        if (isAdminAction(log.action) || adminUserIds.includes(log.userId)) {
          return;
        }
        counted += 1;
        
        const logDate = log.createdAt;
        // The admin's own calendar day (toISOString would use UTC and shift late-night activity)
        const dateKey = `${logDate.getFullYear()}-${String(logDate.getMonth() + 1).padStart(2, '0')}-${String(logDate.getDate()).padStart(2, '0')}`;
        const dayOfWeek = logDate.getDay();
        
        dailyActivity[dateKey] = (dailyActivity[dateKey] || 0) + 1;
        
        // Track unique users per day
        if (!dailyUsers[dateKey]) {
          dailyUsers[dateKey] = new Set();
        }
        if (log.userId) {
          dailyUsers[dateKey].add(log.userId);
        }
      });

      // Convert to array and sort by activity count
      const busiestDays = Object.entries(dailyActivity)
        .map(([dateKey, count]) => {
          const [y, m, d] = dateKey.split('-').map(Number);
          const date = new Date(y, m - 1, d);
          const dayOfWeek = date.getDay();
          return {
            date: dateKey,
            day: dayOfWeek,
            dayName: dayNames[dayOfWeek],
            dateFormatted: date.toLocaleDateString('en-US', { 
              month: 'short', 
              day: 'numeric',
              year: 'numeric'
            }),
            count,
            userCount: dailyUsers[dateKey] ? dailyUsers[dateKey].size : 0,
            percentage: counted ? (count / counted) * 100 : 0
          };
        })
        .sort((a, b) => b.count - a.count);

      return {
        busiestDays,
        totalLogs: counted,
        dateRange: { start, end }
      };
    } catch (error) {
      console.error('Error getting busiest days:', error);
      throw error;
    }
  },

  // Get activity summary by action type
  getActivitySummary: async (options = {}) => {
    try {
      const {
        days = 30,
        startDate = null,
        endDate = null
      } = options;

      let start, end;
      
      if (startDate && endDate) {
        start = new Date(startDate);
        end = new Date(endDate);
      } else {
        end = new Date();
        start = new Date();
        start.setDate(start.getDate() - days);
      }

      const logs = await logApi.getActivityLogsByDateRange(start, end, {
        limitCount: 10000
      });

      // Group logs by action type
      const actionSummary = {};
      
      logs.logs.forEach(log => {
        actionSummary[log.action] = (actionSummary[log.action] || 0) + 1;
      });

      // Convert to array and sort by count
      const summary = Object.entries(actionSummary)
        .map(([action, count]) => ({
          action,
          count,
          percentage: (count / logs.logs.length) * 100
        }))
        .sort((a, b) => b.count - a.count);

      return {
        summary,
        totalLogs: logs.logs.length,
        dateRange: { start, end }
      };
    } catch (error) {
      console.error('Error getting activity summary:', error);
      throw error;
    }
  },

  // Get user activity summary
  getUserActivitySummary: async (userId, options = {}) => {
    try {
      const {
        days = 30,
        startDate = null,
        endDate = null
      } = options;

      let start, end;
      
      if (startDate && endDate) {
        start = new Date(startDate);
        end = new Date(endDate);
      } else {
        end = new Date();
        start = new Date();
        start.setDate(start.getDate() - days);
      }

      const logs = await logApi.getActivityLogsByUser(userId, {
        startDate: start,
        endDate: end,
        limitCount: 10000
      });

      // Group logs by action type
      const actionSummary = {};
      
      logs.logs.forEach(log => {
        actionSummary[log.action] = (actionSummary[log.action] || 0) + 1;
      });

      // Convert to array and sort by count
      const summary = Object.entries(actionSummary)
        .map(([action, count]) => ({
          action,
          count,
          percentage: (count / logs.logs.length) * 100
        }))
        .sort((a, b) => b.count - a.count);

      return {
        summary,
        totalLogs: logs.logs.length,
        dateRange: { start, end },
        userId
      };
    } catch (error) {
      console.error('Error getting user activity summary:', error);
      throw error;
    }
  },

  // Get real-time activity (last hour)
  getRealTimeActivity: async (options = {}) => {
    try {
      const { adminUserIds = [] } = options;
      
      const oneHourAgo = new Date();
      oneHourAgo.setHours(oneHourAgo.getHours() - 1);

      const logs = await logApi.getActivityLogsByDateRange(oneHourAgo, new Date(), {
        limitCount: 1000
      });

      // Group by 10-minute intervals
      const intervalActivity = {};
      
      logs.logs.forEach(log => {
        // Skip admin actions and admin users to focus on regular user activity only
        if (isAdminAction(log.action) || adminUserIds.includes(log.userId)) {
          return;
        }
        
        const minutes = Math.floor(log.createdAt.getMinutes() / 10) * 10;
        const interval = `${log.createdAt.getHours().toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
        intervalActivity[interval] = (intervalActivity[interval] || 0) + 1;
      });

      return {
        intervalActivity,
        totalLogs: logs.logs.length,
        timeRange: { start: oneHourAgo, end: new Date() }
      };
    } catch (error) {
      console.error('Error getting real-time activity:', error);
      throw error;
    }
  }
};

export default logApi;
