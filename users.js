const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const User = require('./User');
const Post = require('./Post');
const { protect } = require('./auth');
const { uploadAvatar, deleteImage } = require('../config/cloudinary');

// ─── GET /api/users/:username ──────────────────────────────────────────────────
router.get('/:username', async (req, res) => {
  try {
    const user = await User.findOne({ username: req.params.username.toLowerCase() })
      .select('-password')
      .populate('followers', '_id username displayName avatar')
      .populate('following', '_id username displayName avatar');

    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Get post count
    const postCount = await Post.countDocuments({ author: user._id });

    res.json({ success: true, user: { ...user.toObject(), postCount } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── GET /api/users/:username/posts ───────────────────────────────────────────
router.get('/:username/posts', async (req, res) => {
  try {
    const user = await User.findOne({ username: req.params.username.toLowerCase() });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip  = (page - 1) * limit;

    const posts = await Post.find({ author: user._id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('author', '_id username displayName avatar');

    const total = await Post.countDocuments({ author: user._id });

    res.json({
      success: true,
      posts,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── PUT /api/users/profile/update ────────────────────────────────────────────
router.put(
  '/profile/update',
  protect,
  [
    body('displayName').optional().trim().isLength({ max: 50 }),
    body('bio').optional().trim().isLength({ max: 300 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(422).json({ success: false, errors: errors.array() });
    }

    try {
      const { displayName, bio } = req.body;
      const updateFields = {};
      if (displayName !== undefined) updateFields.displayName = displayName;
      if (bio !== undefined) updateFields.bio = bio;

      const user = await User.findByIdAndUpdate(
        req.user._id,
        { $set: updateFields },
        { new: true, runValidators: true }
      ).select('-password');

      res.json({ success: true, user });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server error' });
    }
  }
);

// ─── POST /api/users/profile/avatar ───────────────────────────────────────────
router.post('/profile/avatar', protect, (req, res) => {
  uploadAvatar(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    try {
      // Delete old avatar from Cloudinary if it exists
      const currentUser = await User.findById(req.user._id);
      if (currentUser.avatar && currentUser.avatar.includes('cloudinary')) {
        const publicId = currentUser.avatar.split('/').pop().split('.')[0];
        await deleteImage(`socialapp/avatars/${publicId}`).catch(() => {});
      }

      const user = await User.findByIdAndUpdate(
        req.user._id,
        { avatar: req.file.path },
        { new: true }
      ).select('-password');

      res.json({ success: true, avatar: user.avatar, user });
    } catch (error) {
      res.status(500).json({ success: false, message: 'Server error' });
    }
  });
});

// ─── POST /api/users/:id/follow ────────────────────────────────────────────────
router.post('/:id/follow', protect, async (req, res) => {
  try {
    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: "You can't follow yourself" });
    }

    const userToFollow = await User.findById(req.params.id);
    if (!userToFollow) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const isFollowing = req.user.following.includes(req.params.id);

    if (isFollowing) {
      // Unfollow
      await User.findByIdAndUpdate(req.user._id, { $pull: { following: req.params.id } });
      await User.findByIdAndUpdate(req.params.id, { $pull: { followers: req.user._id } });
      res.json({ success: true, message: 'Unfollowed', isFollowing: false });
    } else {
      // Follow
      await User.findByIdAndUpdate(req.user._id, { $addToSet: { following: req.params.id } });
      await User.findByIdAndUpdate(req.params.id, { $addToSet: { followers: req.user._id } });
      res.json({ success: true, message: 'Following', isFollowing: true });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── GET /api/users/search?q=term ─────────────────────────────────────────────
router.get('/search/query', async (req, res) => {
  try {
    const q = req.query.q?.trim();
    if (!q || q.length < 2) {
      return res.json({ success: true, users: [] });
    }

    const users = await User.find({
      $or: [
        { username: { $regex: q, $options: 'i' } },
        { displayName: { $regex: q, $options: 'i' } },
      ],
    })
      .select('_id username displayName avatar bio')
      .limit(10);

    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
