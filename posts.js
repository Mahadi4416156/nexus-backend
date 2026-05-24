const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const Post = require('./Post');
const Comment = require('./Comment');
const { protect, optionalAuth } = require('./auth');
const { uploadPostImages, deleteImage } = require('../config/cloudinary');

// ─── GET /api/posts/feed ───────────────────────────────────────────────────────
// Returns paginated posts for the news feed (all public posts, newest first)
router.get('/feed', optionalAuth, async (req, res) => {
  try {
    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip  = (page - 1) * limit;

    const posts = await Post.find({ visibility: 'public' })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('author', '_id username displayName avatar')
      .lean();

    // Attach isLiked flag for authenticated users
    const userId = req.user?._id?.toString();
    const enriched = posts.map((post) => ({
      ...post,
      likeCount:   post.likes.length,
      isLiked:     userId ? post.likes.map(String).includes(userId) : false,
    }));

    const total = await Post.countDocuments({ visibility: 'public' });

    res.json({
      success: true,
      posts: enriched,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    console.error('Feed error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── POST /api/posts ───────────────────────────────────────────────────────────
router.post('/', protect, (req, res) => {
  uploadPostImages(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ success: false, message: err.message });
    }

    const { error: validErr } = (() => {
      if (!req.body.content?.trim() && (!req.files || req.files.length === 0)) {
        return { error: 'Post must have text content or at least one image' };
      }
      if (req.body.content && req.body.content.length > 2000) {
        return { error: 'Post content cannot exceed 2000 characters' };
      }
      return { error: null };
    })();

    if (validErr) {
      return res.status(422).json({ success: false, message: validErr });
    }

    try {
      const images = (req.files || []).map((file) => ({
        url:      file.path,
        publicId: file.filename,
      }));

      const post = await Post.create({
        author:     req.user._id,
        content:    req.body.content?.trim() || '',
        images,
        visibility: req.body.visibility || 'public',
      });

      await post.populate('author', '_id username displayName avatar');

      res.status(201).json({
        success: true,
        post: { ...post.toObject(), likeCount: 0, isLiked: false },
      });
    } catch (error) {
      console.error('Create post error:', error);
      res.status(500).json({ success: false, message: 'Server error' });
    }
  });
});

// ─── GET /api/posts/:id ────────────────────────────────────────────────────────
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    const post = await Post.findById(req.params.id)
      .populate('author', '_id username displayName avatar')
      .lean();

    if (!post) {
      return res.status(404).json({ success: false, message: 'Post not found' });
    }

    const userId = req.user?._id?.toString();
    res.json({
      success: true,
      post: {
        ...post,
        likeCount: post.likes.length,
        isLiked: userId ? post.likes.map(String).includes(userId) : false,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── PUT /api/posts/:id ────────────────────────────────────────────────────────
router.put('/:id', protect, async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ success: false, message: 'Post not found' });

    if (post.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    const { content, visibility } = req.body;
    if (content !== undefined) post.content = content.trim();
    if (visibility !== undefined) post.visibility = visibility;

    await post.save();
    await post.populate('author', '_id username displayName avatar');

    res.json({ success: true, post });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── DELETE /api/posts/:id ─────────────────────────────────────────────────────
router.delete('/:id', protect, async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ success: false, message: 'Post not found' });

    if (post.author.toString() !== req.user._id.toString()) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    // Delete images from Cloudinary
    for (const img of post.images) {
      await deleteImage(img.publicId).catch(() => {});
    }

    await Comment.deleteMany({ post: post._id });
    await post.deleteOne();

    res.json({ success: true, message: 'Post deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// ─── POST /api/posts/:id/like ──────────────────────────────────────────────────
router.post('/:id/like', protect, async (req, res) => {
  try {
    const post = await Post.findById(req.params.id);
    if (!post) return res.status(404).json({ success: false, message: 'Post not found' });

    const userId   = req.user._id;
    const isLiked  = post.likes.includes(userId);

    if (isLiked) {
      post.likes.pull(userId);
    } else {
      post.likes.addToSet(userId);
    }
    await post.save();

    res.json({
      success:   true,
      isLiked:   !isLiked,
      likeCount: post.likes.length,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
